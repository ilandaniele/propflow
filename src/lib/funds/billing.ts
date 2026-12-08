import { and, eq, gte, isNotNull, isNull, lte, ne, or } from 'drizzle-orm';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { charges, commonCharges, contracts, fundBillings, units } from '@/lib/db/schema';
import { centsToAmount, toCents, type CommonSplitMethod, type CommonSplitUnit } from '@/lib/finance/common-charge-split';
import { shiftMonth } from '@/lib/finance/month';
import { monthBounds } from '@/lib/finance/utility-split';
import { contributionCents, planFee, type OccupancySpan } from './fund-math';
import type { FundRecord } from './queries';

interface ChargeDraft {
  contractId: string;
  tenantId: string;
  cents: number;
  period: string;
  dueDate: string;
  description: string;
}

interface BillingHeader {
  orgId: string;
  fundId: string;
  kind: 'contribution' | 'fee';
  description: string;
  period: string;
  installments: number;
  method: CommonSplitMethod | null;
  createdBy: string;
}

export type BillingOutcome =
  | { status: 'duplicate' | 'nothing_to_bill' | 'no_units' | 'invalid_total' }
  | { status: 'missing_area'; unitLabels: string[] }
  | { status: 'done'; created: number; billedAmount: string; unbilledAmount: string };

async function alreadyBilled(fundId: string, kind: BillingHeader['kind'], period: string, description: string) {
  const [row] = await db
    .select({ id: fundBillings.id })
    .from(fundBillings)
    .where(and(eq(fundBillings.fundId, fundId), eq(fundBillings.kind, kind), eq(fundBillings.period, period), eq(fundBillings.description, description)))
    .limit(1);
  return Boolean(row);
}

async function insertBilling(header: BillingHeader, drafts: ChargeDraft[]) {
  const fundBillingId = crypto.randomUUID();
  const totalCents = drafts.reduce((sum, draft) => sum + draft.cents, 0);
  const rows = drafts.map((draft) => ({
    orgId: header.orgId,
    contractId: draft.contractId,
    tenantId: draft.tenantId,
    period: draft.period,
    description: draft.description,
    amount: centsToAmount(draft.cents),
    dueDate: draft.dueDate,
    fundBillingId,
  }));
  const insertHeader = db.insert(fundBillings).values({ id: fundBillingId, ...header, totalCents });
  const inserts = chunk(rows, rowsPerInsert(charges)).map((part) => db.insert(charges).values(part));
  const batch = asBatch([insertHeader, ...inserts]);
  if (batch) await db.batch(batch);
  return totalCents;
}

export interface ContributionRequest {
  month: string;
  dueDate: string;
  createdBy: string;
}

/** Bills a percent fund's share of every common-expense charge of its property for one month. */
export async function billContribution(fund: FundRecord, orgId: string, request: ContributionRequest): Promise<BillingOutcome> {
  const period = monthBounds(request.month).first;
  if (await alreadyBilled(fund.id, 'contribution', period, fund.name)) return { status: 'duplicate' };

  const base = await db
    .select({ contractId: charges.contractId, tenantId: charges.tenantId, amount: charges.amount })
    .from(charges)
    .innerJoin(commonCharges, eq(commonCharges.id, charges.commonChargeId))
    .where(and(eq(charges.orgId, orgId), eq(commonCharges.orgId, orgId), eq(commonCharges.propertyId, fund.propertyId), eq(commonCharges.period, period)));

  const drafts = base
    .map((row) => ({
      contractId: row.contractId,
      tenantId: row.tenantId,
      cents: contributionCents(toCents(Number(row.amount)), fund.percentBp ?? 0),
      period,
      dueDate: request.dueDate,
      description: fund.name,
    }))
    .filter((draft) => draft.cents > 0);
  if (drafts.length === 0) return { status: 'nothing_to_bill' };

  const billed = await insertBilling(
    { orgId, fundId: fund.id, kind: 'contribution', description: fund.name, period, installments: 1, method: null, createdBy: request.createdBy },
    drafts,
  );
  return { status: 'done', created: drafts.length, billedAmount: centsToAmount(billed), unbilledAmount: centsToAmount(0) };
}

export interface FeeLevyRequest {
  description: string;
  totalAmount: number;
  installments: number;
  startMonth: string;
  dueDay: number;
  method: CommonSplitMethod;
  createdBy: string;
}

export const feeMonths = (startMonth: string, installments: number) =>
  Array.from({ length: installments }, (_, index) => shiftMonth(startMonth, index));

function loadOccupancy(orgId: string, propertyId: string, first: string, last: string) {
  return db
    .select({
      unitId: units.id,
      label: units.label,
      areaM2: units.areaM2,
      contractId: contracts.id,
      tenantId: contracts.tenantId,
      startDate: contracts.startDate,
      endDate: contracts.endDate,
      actualExitDate: contracts.actualExitDate,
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
    .where(and(eq(units.orgId, orgId), eq(units.propertyId, propertyId)))
    .orderBy(contracts.startDate);
}

/** Splits an extraordinary fee among the property's units, then into monthly installment charges. */
export async function levyFee(fund: FundRecord, orgId: string, request: FeeLevyRequest): Promise<BillingOutcome> {
  const months = feeMonths(request.startMonth, request.installments);
  const period = monthBounds(request.startMonth).first;
  if (await alreadyBilled(fund.id, 'fee', period, request.description)) return { status: 'duplicate' };

  const rows = await loadOccupancy(orgId, fund.propertyId, period, monthBounds(months[months.length - 1]).last);
  const unitsById = new Map<string, CommonSplitUnit>();
  const spans: OccupancySpan[] = [];
  for (const row of rows) {
    unitsById.set(row.unitId, { unitId: row.unitId, label: row.label, areaM2: row.areaM2 === null ? null : Number(row.areaM2) });
    if (row.contractId && row.tenantId && row.startDate) {
      spans.push({ unitId: row.unitId, contractId: row.contractId, tenantId: row.tenantId, startDate: row.startDate, endDate: row.endDate, actualExitDate: row.actualExitDate });
    }
  }

  const totalCents = toCents(request.totalAmount);
  const plan = planFee({ totalCents, installments: request.installments, startMonth: request.startMonth, method: request.method }, [...unitsById.values()], spans);
  if (!plan.ok) return plan.reason === 'missing_area' ? { status: 'missing_area', unitLabels: plan.unitLabels } : { status: plan.reason };

  const dueDay = String(request.dueDay).padStart(2, '0');
  const drafts = plan.installments.flatMap((installment) => installment.charges
    .filter((charge) => charge.cents > 0)
    .map((charge) => ({
      contractId: charge.contractId,
      tenantId: charge.tenantId,
      cents: charge.cents,
      period: `${installment.month}-01`,
      dueDate: `${installment.month}-${dueDay}`,
      description: `${request.description} (${installment.index}/${request.installments})`,
    })));
  if (drafts.length === 0) return { status: 'nothing_to_bill' };

  await insertBilling(
    { orgId, fundId: fund.id, kind: 'fee', description: request.description, period, installments: request.installments, method: request.method, createdBy: request.createdBy },
    drafts,
  );
  return { status: 'done', created: drafts.length, billedAmount: centsToAmount(plan.billedCents), unbilledAmount: centsToAmount(plan.unbilledCents) };
}
