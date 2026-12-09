import { and, eq, gt, gte, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { isUniqueViolation } from '@/lib/db/errors';
import { charges, commonCharges, contracts, tenants, units } from '@/lib/db/schema';
import { payrollMonthTotal } from '@/lib/payroll/queries';
import { monthBounds } from './utility-split';
import {
  centsToAmount,
  chargesForShares,
  splitCommonCharge,
  toCents,
  type CommonSplitMethod,
  type ContractCharge,
  type UnitOccupant,
} from './common-charge-split';

export interface CommonChargeRequest {
  orgId: string;
  propertyId: string;
  description: string;
  totalAmount: number;
  method: CommonSplitMethod;
  month: string;
  dueDate: string;
  includePayroll?: boolean;
  /** Payroll total (cents) the admin saw in the preview; creation is refused if it changed since. */
  expectedPayrollCents?: number;
}

export interface CommonChargePreviewRow {
  unitId: string;
  label: string;
  amount: string;
  tenants: string[];
}

export type CommonChargePlan =
  | { status: 'no_units' | 'invalid_total' | 'payroll_currency' }
  | { status: 'missing_area'; unitLabels: string[] }
  | {
    status: 'ok';
    rows: CommonChargePreviewRow[];
    charges: ContractCharge[];
    payrollCents: number;
    payrollAmount: string;
    totalAmount: string;
    billedAmount: string;
    unbilledAmount: string;
  };

function loadUnitsWithOccupants(orgId: string, propertyId: string, month: string) {
  const { first, last } = monthBounds(month);
  return db
    .select({
      unitId: units.id,
      label: units.label,
      areaM2: units.areaM2,
      contractId: contracts.id,
      tenantId: contracts.tenantId,
      tenantName: tenants.fullName,
    })
    .from(units)
    .leftJoin(contracts, and(
      eq(contracts.unitId, units.id),
      eq(contracts.orgId, orgId),
      or(ne(contracts.status, 'terminated'), isNotNull(contracts.actualExitDate)),
      lte(contracts.startDate, last),
      or(isNull(contracts.endDate), gte(contracts.endDate, first)),
      or(isNull(contracts.actualExitDate), gte(contracts.actualExitDate, first)),
    ))
    .leftJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, orgId)))
    .where(and(eq(units.orgId, orgId), eq(units.propertyId, propertyId)))
    .orderBy(contracts.startDate);
}

type UnitRow = Awaited<ReturnType<typeof loadUnitsWithOccupants>>[number];

function groupRows(rows: UnitRow[]) {
  const unitsById = new Map<string, { unitId: string; label: string; areaM2: number | null; tenants: string[] }>();
  const occupants: UnitOccupant[] = [];
  for (const row of rows) {
    const unit = unitsById.get(row.unitId) ?? { unitId: row.unitId, label: row.label, areaM2: row.areaM2 === null ? null : Number(row.areaM2), tenants: [] };
    unitsById.set(row.unitId, unit);
    if (row.contractId && row.tenantId) {
      occupants.push({ unitId: row.unitId, contractId: row.contractId, tenantId: row.tenantId });
      unit.tenants.push(row.tenantName ?? '—');
    }
  }
  return { units: [...unitsById.values()], occupants };
}

export async function planCommonCharge(request: CommonChargeRequest): Promise<CommonChargePlan> {
  const noPayroll = { cents: 0, hasForeignCurrency: false };
  const [unitRows, payroll] = await Promise.all([
    loadUnitsWithOccupants(request.orgId, request.propertyId, request.month),
    request.includePayroll ? payrollMonthTotal(request.orgId, request.propertyId, request.month) : noPayroll,
  ]);
  if (payroll.hasForeignCurrency) return { status: 'payroll_currency' };

  const grouped = groupRows(unitRows);
  const split = splitCommonCharge((toCents(request.totalAmount) + payroll.cents) / 100, request.method, grouped.units);
  if (!split.ok) return split.reason === 'missing_area' ? { status: 'missing_area', unitLabels: split.unitLabels } : { status: split.reason };

  const tenantsByUnit = new Map(grouped.units.map((unit) => [unit.unitId, unit.tenants]));
  const contractCharges = chargesForShares(split.shares, grouped.occupants);
  const billedCents = contractCharges.reduce((sum, charge) => sum + charge.cents, 0);
  const totalCents = split.shares.reduce((sum, share) => sum + share.cents, 0);
  return {
    status: 'ok',
    rows: split.shares.map((share) => ({ unitId: share.unitId, label: share.label, amount: centsToAmount(share.cents), tenants: tenantsByUnit.get(share.unitId) ?? [] })),
    charges: contractCharges,
    payrollCents: payroll.cents,
    payrollAmount: centsToAmount(payroll.cents),
    totalAmount: centsToAmount(totalCents),
    billedAmount: centsToAmount(billedCents),
    unbilledAmount: centsToAmount(totalCents - billedCents),
  };
}

async function findDuplicate(request: CommonChargeRequest, period: string, withPayroll: boolean): Promise<'duplicate' | 'payroll_duplicate' | null> {
  const scope = and(
    eq(commonCharges.orgId, request.orgId),
    eq(commonCharges.propertyId, request.propertyId),
    eq(commonCharges.period, period),
  );
  const [sameDescription] = await db
    .select({ id: commonCharges.id })
    .from(commonCharges)
    .where(and(scope, eq(commonCharges.description, request.description)))
    .limit(1);
  if (sameDescription) return 'duplicate';
  if (!withPayroll) return null;

  const [billedPayroll] = await db
    .select({ id: commonCharges.id })
    .from(commonCharges)
    .where(and(scope, gt(commonCharges.payrollCents, 0)))
    .limit(1);
  return billedPayroll ? 'payroll_duplicate' : null;
}

export type CreateCommonChargeOutcome =
  | Exclude<CommonChargePlan, { status: 'ok' }>
  | { status: 'duplicate' }
  | { status: 'payroll_duplicate' }
  | { status: 'payroll_changed' }
  | { status: 'nothing_to_bill' }
  | { status: 'done'; created: number; billedAmount: string };

export async function createCommonCharge(request: CommonChargeRequest, createdBy: string): Promise<CreateCommonChargeOutcome> {
  const plan = await planCommonCharge(request);
  if (plan.status !== 'ok') return plan;
  if (plan.charges.length === 0) return { status: 'nothing_to_bill' };
  if (request.includePayroll && request.expectedPayrollCents !== plan.payrollCents) return { status: 'payroll_changed' };

  const period = monthBounds(request.month).first;
  const duplicate = await findDuplicate(request, period, plan.payrollCents > 0);
  if (duplicate) return { status: duplicate };

  const commonChargeId = crypto.randomUUID();
  const chargeRows = plan.charges.map((charge) => ({
    orgId: request.orgId,
    contractId: charge.contractId,
    tenantId: charge.tenantId,
    period,
    description: request.description,
    amount: centsToAmount(charge.cents),
    dueDate: request.dueDate,
    commonChargeId,
  }));
  const header = db.insert(commonCharges).values({
    id: commonChargeId,
    orgId: request.orgId,
    propertyId: request.propertyId,
    description: request.description,
    totalAmount: plan.totalAmount,
    method: request.method,
    period,
    dueDate: request.dueDate,
    payrollCents: plan.payrollCents,
    createdBy,
  });
  const inserts = chunk(chargeRows, rowsPerInsert(charges)).map((part) => db.insert(charges).values(part));
  const batch = asBatch([header, ...inserts]);
  try {
    if (batch) await db.batch(batch);
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    // A concurrent request won the race; the batch is atomic, so nothing was written.
    const raced = await findDuplicate(request, period, plan.payrollCents > 0);
    if (raced) return { status: raced };
    throw e;
  }

  return { status: 'done', created: chargeRows.length, billedAmount: plan.billedAmount };
}
