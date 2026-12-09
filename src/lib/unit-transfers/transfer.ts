import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { isConstraintError, isUniqueViolation } from '@/lib/db/errors';
import { asBatch, chunk } from '@/lib/db/batch';
import { charges, contracts, tenants, unitTransfers, units } from '@/lib/db/schema';
import { planChargeTransfer, previousDay } from './proration';
import { batchChargeFilter, type ActiveContract, type TransferChargeRow } from './queries';

export interface NewParty {
  fullName: string;
  email?: string;
  phone?: string;
}

export interface UnitTransferInput {
  orgId: string;
  actorId: string;
  unitId: string;
  deliveryDate: string;
  contract: ActiveContract;
  toTenantId?: string;
  newParty?: NewParty;
  charges: readonly TransferChargeRow[];
  /** Approved payments of the developer's contract when the plan was made; a different count means the settlement moved. */
  approvedPaymentCount: number;
}

/** Column the closing sentinel nulls out when the batch does not match the plan. */
const SENTINEL_COLUMN = 'unit_transfers.delivery_date';

/** True when the transfer lost a race: another transfer took the contract or the data changed since it was planned. */
export function isTransferConflict(error: unknown): boolean {
  return isUniqueViolation(error, 'unit_transfers.from_contract_id')
    || isConstraintError(error, `NOT NULL constraint failed: ${SENTINEL_COLUMN}`);
}

/** Pairs per UPDATE: two bound parameters each, within D1's 100 per statement along with the filter and values. */
const MOVE_CHUNK = 30;

/**
 * Runs the whole transfer as one D1 batch, which D1 executes as a single transaction.
 *
 * The plan was made from rows read earlier, so every statement re-checks them: charges are touched only
 * while still on the developer's contract with the amount that was read, not invoiced, not tied to a
 * sanction or amenity booking and without an open or settled payment link. The buyer's share of a split
 * charge is an INSERT...SELECT behind the same guards and runs before the UPDATE that shrinks the original.
 *
 * A guard that stops matching makes its statement affect 0 rows, which D1 does not report. The closing
 * statement is therefore a sentinel: an INSERT...SELECT into unit_transfers whose delivery_date is NULL (NOT NULL
 * violation) unless the batch ended exactly as planned, which rolls everything back. It checks that the
 * old contract is terminated by this transfer, that the buyer holds exactly the planned number of
 * charges, that the developer keeps exactly the charges left over, and that approved payments are unchanged.
 * A second transfer of the same contract fails on the unique from_contract_id index instead.
 */
export async function executeUnitTransfer(input: UnitTransferInput): Promise<{ transferId: string; toTenantId: string }> {
  const { orgId, unitId, deliveryDate, contract } = input;
  const toTenantId = input.toTenantId ?? crypto.randomUUID();
  const toContractId = crypto.randomUUID();
  const transferId = crypto.randomUUID();
  const plan = planChargeTransfer(input.charges, deliveryDate, contract.startDate);
  const byId = new Map(input.charges.map((charge) => [charge.id, charge]));
  const deliveryMonth = deliveryDate.slice(0, 7);
  const exitDate = previousDay(deliveryDate);
  const now = new Date();
  const nowMs = now.getTime();
  const stillTransferable = batchChargeFilter(orgId, contract.id, deliveryMonth);
  const unchanged = (id: string) => {
    const source = byId.get(id)!;
    return and(stillTransferable, eq(charges.id, id), eq(charges.amount, source.amount))!;
  };

  const statements: BatchItem<'sqlite'>[] = [];
  if (input.newParty) {
    statements.push(db.insert(tenants).values({ id: toTenantId, orgId, unitId, ...input.newParty }));
  }
  statements.push(
    db.update(contracts)
      .set({ status: 'terminated', actualExitDate: exitDate, exitReason: 'unit_transfer', updatedAt: now })
      .where(and(eq(contracts.id, contract.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active'), isNull(contracts.actualExitDate))),
    db.insert(contracts).values({
      id: toContractId,
      orgId,
      unitId,
      tenantId: toTenantId,
      startDate: deliveryDate,
      endDate: contract.endDate,
      monthlyRent: contract.monthlyRent,
      contractType: contract.contractType,
      deposit: contract.deposit,
      durationMonths: contract.durationMonths,
      status: 'active',
    }),
  );
  for (const split of plan.split) {
    statements.push(
      // Column order of `charges`: the insert builder lists every column and this SELECT must fill them in that order.
      db.insert(charges).select(sql`
        SELECT ${crypto.randomUUID()}, ${charges.orgId}, ${toContractId}, ${toTenantId}, ${charges.period}, ${charges.description}, ${split.toAmount},
          max(${charges.dueDate}, ${deliveryDate}), ${charges.kind}, ${charges.commonChargeId}, NULL, NULL, ${charges.fundBillingId}, ${nowMs}, ${nowMs}
        FROM ${charges}
        WHERE ${unchanged(split.id)}`),
      db.update(charges)
        .set({ amount: split.fromAmount, updatedAt: now })
        .where(unchanged(split.id)),
    );
  }
  for (const ids of chunk(plan.move, MOVE_CHUNK)) {
    statements.push(db.update(charges)
      .set({ contractId: toContractId, tenantId: toTenantId, dueDate: sql`max(${charges.dueDate}, ${deliveryDate})`, updatedAt: now })
      .where(and(stillTransferable, or(...ids.map((id) => and(eq(charges.id, id), eq(charges.amount, byId.get(id)!.amount))))!)));
  }
  // A buyer who already holds another unit keeps it: only a buyer without a unit is placed in this one.
  if (!input.newParty) {
    statements.push(db.update(tenants).set({ unitId, updatedAt: now })
      .where(and(eq(tenants.id, toTenantId), eq(tenants.orgId, orgId), isNull(tenants.unitId))));
  }
  statements.push(
    db.update(tenants).set({ unitId: null, updatedAt: now })
      .where(and(eq(tenants.id, contract.tenantId), eq(tenants.orgId, orgId), eq(tenants.unitId, unitId))),
    db.update(units).set({ status: 'occupied', updatedAt: now }).where(and(eq(units.id, unitId), eq(units.orgId, orgId))),
  );

  const buyerCharges = plan.split.length + plan.move.length;
  const developerCharges = input.charges.length - plan.move.length;
  statements.push(db.insert(unitTransfers).select(sql`
    SELECT ${transferId}, ${orgId}, ${unitId}, ${contract.id}, ${toContractId}, ${contract.tenantId}, ${toTenantId},
      CASE WHEN
        (SELECT count(*) FROM contracts WHERE id = ${contract.id} AND org_id = ${orgId} AND status = 'terminated' AND actual_exit_date = ${exitDate} AND exit_reason = 'unit_transfer') = 1
        AND (SELECT count(*) FROM charges WHERE org_id = ${orgId} AND contract_id = ${toContractId}) = ${buyerCharges}
        AND (SELECT count(*) FROM charges WHERE ${stillTransferable}) = ${developerCharges}
        AND (SELECT count(*) FROM payments WHERE org_id = ${orgId} AND contract_id = ${contract.id} AND status = 'approved') = ${input.approvedPaymentCount}
      THEN ${deliveryDate} ELSE NULL END,
      ${input.actorId}, ${nowMs}`));

  await db.batch(asBatch(statements)!);
  return { transferId, toTenantId };
}
