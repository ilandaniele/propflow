import { and, asc, eq, inArray, lt, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '@/lib/db';
import { charges, contracts, payments, properties, units } from '@/lib/db/schema';

/** Contracts read per round trip; the loader keeps paging until none are left. */
export const BALANCE_PAGE_SIZE = 500;

export interface ContractBalance {
  contractId: string;
  contractStatus: string;
  unitId: string;
  unitLabel: string;
  propertyId: string;
  propertyName: string;
  chargedCents: number;
  paidCents: number;
  balanceCents: number;
  overdueCents: number;
}

export type ContractBalanceScope = { propertyId: string } | { tenantId: string } | { tenantIds: string[] };

const cents = (column: AnyColumn) => sql<number>`COALESCE(SUM(CAST(ROUND(CAST(${column} AS REAL) * 100) AS INTEGER)), 0)`;

function scopeCondition(scope: ContractBalanceScope) {
  if ('propertyId' in scope) return eq(units.propertyId, scope.propertyId);
  if ('tenantIds' in scope) return inArray(contracts.tenantId, scope.tenantIds);
  return eq(contracts.tenantId, scope.tenantId);
}

/**
 * Charges, approved payments and overdue amount per contract, scoped to one property or to the tenant records of the org.
 * Payments settle the oldest charges first, so the overdue part is what charges already due exceed the payments.
 * Every matching contract is returned: the query pages through them instead of cutting the list off.
 */
export async function loadContractBalances(orgId: string, scope: ContractBalanceScope, today: string): Promise<ContractBalance[]> {
  if ('tenantIds' in scope && scope.tenantIds.length === 0) return [];
  const charged = db
    .select({ contractId: charges.contractId, total: cents(charges.amount).as('charged_total') })
    .from(charges)
    .where(eq(charges.orgId, orgId))
    .groupBy(charges.contractId)
    .as('charged');
  const due = db
    .select({ contractId: charges.contractId, total: cents(charges.amount).as('due_total') })
    .from(charges)
    .where(and(eq(charges.orgId, orgId), lt(charges.dueDate, today)))
    .groupBy(charges.contractId)
    .as('due');
  const paid = db
    .select({ contractId: payments.contractId, total: cents(payments.amount).as('paid_total') })
    .from(payments)
    .where(and(eq(payments.orgId, orgId), eq(payments.status, 'approved')))
    .groupBy(payments.contractId)
    .as('paid');

  const query = db
    .select({
      contractId: contracts.id,
      contractStatus: contracts.status,
      unitId: units.id,
      unitLabel: units.label,
      propertyId: properties.id,
      propertyName: properties.name,
      chargedCents: sql<number>`COALESCE(${charged.total}, 0)`,
      dueCents: sql<number>`COALESCE(${due.total}, 0)`,
      paidCents: sql<number>`COALESCE(${paid.total}, 0)`,
    })
    .from(contracts)
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .innerJoin(properties, and(eq(properties.id, units.propertyId), eq(properties.orgId, orgId)))
    .leftJoin(charged, eq(charged.contractId, contracts.id))
    .leftJoin(due, eq(due.contractId, contracts.id))
    .leftJoin(paid, eq(paid.contractId, contracts.id))
    .where(and(eq(contracts.orgId, orgId), scopeCondition(scope)))
    .orderBy(asc(properties.name), asc(units.label), asc(contracts.startDate), asc(contracts.id))
    .$dynamic();

  const rows: Awaited<typeof query> = [];
  for (let offset = 0; ; offset += BALANCE_PAGE_SIZE) {
    const page = await query.limit(BALANCE_PAGE_SIZE).offset(offset);
    rows.push(...page);
    if (page.length < BALANCE_PAGE_SIZE) break;
  }

  return rows.map(({ dueCents, ...row }) => {
    const chargedCents = Number(row.chargedCents);
    const paidCents = Number(row.paidCents);
    return {
      ...row,
      chargedCents,
      paidCents,
      balanceCents: chargedCents - paidCents,
      overdueCents: Math.max(0, Number(dueCents) - paidCents),
    };
  });
}

export interface UnitBalance {
  unitId: string;
  unitLabel: string;
  balanceCents: number;
  overdueCents: number;
}

/**
 * One row per unit with its active contract's figures only (rows arrive oldest first, so the newest active
 * contract wins), so what a previous holder owes or is owed never lands on the current occupant's unit.
 */
export function balancesByUnit(rows: readonly ContractBalance[]): UnitBalance[] {
  const byUnit = new Map<string, UnitBalance>();
  for (const row of rows) {
    if (row.contractStatus !== 'active') continue;
    byUnit.set(row.unitId, { unitId: row.unitId, unitLabel: row.unitLabel, balanceCents: row.balanceCents, overdueCents: row.overdueCents });
  }
  return [...byUnit.values()];
}

/** Outstanding debt of contracts that are no longer active, one aggregate for the property; a credit on one contract never offsets another's debt. */
export function formerOccupantsDebtCents(rows: readonly ContractBalance[]): number {
  return rows
    .filter((row) => row.contractStatus !== 'active')
    .reduce((sum, row) => sum + Math.max(0, row.balanceCents), 0);
}
