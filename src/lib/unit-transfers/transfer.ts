import { and, eq, inArray } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { charges, contracts, tenants, unitTransfers, units } from '@/lib/db/schema';
import { planChargeTransfer, previousDay } from './proration';
import type { ActiveContract, TransferChargeRow } from './queries';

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
}

export async function executeUnitTransfer(input: UnitTransferInput): Promise<{ transferId: string; toTenantId: string }> {
  const { orgId, unitId, deliveryDate, contract } = input;
  const toTenantId = input.toTenantId ?? crypto.randomUUID();
  const toContractId = crypto.randomUUID();
  const transferId = crypto.randomUUID();
  const plan = planChargeTransfer(input.charges, deliveryDate);
  const byId = new Map(input.charges.map((charge) => [charge.id, charge]));
  const now = new Date();

  const statements: BatchItem<'sqlite'>[] = [];
  if (input.newParty) {
    statements.push(db.insert(tenants).values({ id: toTenantId, orgId, unitId, ...input.newParty }));
  }
  statements.push(
    db.update(contracts)
      .set({ status: 'terminated', actualExitDate: previousDay(deliveryDate), exitReason: 'unit_transfer', updatedAt: now })
      .where(and(eq(contracts.id, contract.id), eq(contracts.orgId, orgId))),
    db.insert(contracts).values({
      id: toContractId,
      orgId,
      unitId,
      tenantId: toTenantId,
      startDate: deliveryDate,
      endDate: contract.endDate && contract.endDate > deliveryDate ? contract.endDate : null,
      monthlyRent: contract.monthlyRent,
      contractType: contract.contractType,
      status: 'active',
    }),
    db.insert(unitTransfers).values({
      id: transferId,
      orgId,
      unitId,
      fromContractId: contract.id,
      toContractId,
      fromTenantId: contract.tenantId,
      toTenantId,
      deliveryDate,
      createdBy: input.actorId,
    }),
  );
  for (const split of plan.split) {
    statements.push(db.update(charges)
      .set({ amount: split.fromAmount, updatedAt: now })
      .where(and(eq(charges.id, split.id), eq(charges.orgId, orgId))));
  }
  const splitRows = plan.split.map((split) => {
    const source = byId.get(split.id)!;
    return {
      orgId,
      contractId: toContractId,
      tenantId: toTenantId,
      period: source.period,
      description: source.description,
      amount: split.toAmount,
      dueDate: source.dueDate,
      kind: source.kind,
      commonChargeId: source.commonChargeId,
      fundBillingId: source.fundBillingId,
    };
  });
  for (const rows of chunk(splitRows, rowsPerInsert(charges))) statements.push(db.insert(charges).values(rows));
  for (const ids of chunk(plan.move, 90)) {
    statements.push(db.update(charges)
      .set({ contractId: toContractId, tenantId: toTenantId, updatedAt: now })
      .where(and(eq(charges.orgId, orgId), eq(charges.contractId, contract.id), inArray(charges.id, ids))));
  }
  if (!input.newParty) {
    statements.push(db.update(tenants).set({ unitId, updatedAt: now }).where(and(eq(tenants.id, toTenantId), eq(tenants.orgId, orgId))));
  }
  statements.push(
    db.update(tenants).set({ unitId: null, updatedAt: now })
      .where(and(eq(tenants.id, contract.tenantId), eq(tenants.orgId, orgId), eq(tenants.unitId, unitId))),
    db.update(units).set({ status: 'occupied', updatedAt: now }).where(and(eq(units.id, unitId), eq(units.orgId, orgId))),
  );

  await db.batch(asBatch(statements)!);
  return { transferId, toTenantId };
}
