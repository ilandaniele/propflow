import { and, asc, eq, lt, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '@/lib/db';
import { charges, contracts, payments, properties, units } from '@/lib/db/schema';

export const MAX_BALANCE_ROWS = 500;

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

export type ContractBalanceScope = { propertyId: string } | { tenantId: string };

const cents = (column: AnyColumn) => sql<number>`COALESCE(SUM(CAST(ROUND(CAST(${column} AS REAL) * 100) AS INTEGER)), 0)`;

function scopeCondition(scope: ContractBalanceScope) {
  return 'propertyId' in scope ? eq(units.propertyId, scope.propertyId) : eq(contracts.tenantId, scope.tenantId);
}

/**
 * Charges, approved payments and overdue amount per contract, scoped to one property or one tenant of the org.
 * Payments settle the oldest charges first, so the overdue part is what charges already due exceed the payments.
 */
export async function loadContractBalances(orgId: string, scope: ContractBalanceScope, today: string): Promise<ContractBalance[]> {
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

  const rows = await db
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
    .orderBy(asc(properties.name), asc(units.label), asc(contracts.startDate))
    .limit(MAX_BALANCE_ROWS);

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

/** Folds every contract of a unit into one row, so a unit's debt shows no matter who held it. */
export function balancesByUnit(rows: readonly ContractBalance[]): UnitBalance[] {
  const byUnit = new Map<string, UnitBalance>();
  for (const row of rows) {
    const unit = byUnit.get(row.unitId) ?? { unitId: row.unitId, unitLabel: row.unitLabel, balanceCents: 0, overdueCents: 0 };
    unit.balanceCents += row.balanceCents;
    unit.overdueCents += row.overdueCents;
    byUnit.set(row.unitId, unit);
  }
  return [...byUnit.values()];
}
