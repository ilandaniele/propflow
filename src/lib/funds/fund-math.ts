import { allocatePayments } from '@/lib/finance/aging';
import {
  allocateCents,
  chargesForShares,
  splitCommonCharge,
  type CommonSplitMethod,
  type CommonSplitUnit,
  type ContractCharge,
  type UnitOccupant,
} from '@/lib/finance/common-charge-split';
import { shiftMonth } from '@/lib/finance/month';
import { monthBounds } from '@/lib/finance/utility-split';

export const FUND_KINDS = ['reserve', 'works'] as const;
export type FundKind = (typeof FUND_KINDS)[number];
export const FUND_RULES = ['percent', 'installments'] as const;
export type FundRule = (typeof FUND_RULES)[number];

const BASIS_POINTS = 10_000;

export const percentToBp = (percent: number) => Math.round(percent * 100);

export const bpToPercent = (bp: number) => bp / 100;

/** A fund's share of one common-expense charge, rounded half up to the cent. */
export const contributionCents = (baseCents: number, percentBp: number) => Math.round((baseCents * percentBp) / BASIS_POINTS);

/** Splits `totalCents` into `count` monthly installments; leftover cents go to the first installments. */
export const installmentCents = (totalCents: number, count: number) => allocateCents(totalCents, Array.from({ length: count }, () => 1));

export interface OccupancySpan extends UnitOccupant {
  startDate: string;
  endDate: string | null;
  actualExitDate: string | null;
}

export function activeInMonth(span: OccupancySpan, month: string): boolean {
  const { first, last } = monthBounds(month);
  return span.startDate <= last
    && (span.endDate === null || span.endDate >= first)
    && (span.actualExitDate === null || span.actualExitDate >= first);
}

export interface FeeInstallment {
  index: number;
  month: string;
  charges: ContractCharge[];
}

export type FeePlan =
  | { ok: false; reason: 'invalid_total' | 'no_units' }
  | { ok: false; reason: 'missing_area'; unitLabels: string[] }
  | { ok: true; installments: FeeInstallment[]; billedCents: number; unbilledCents: number };

export interface FeeRequest {
  totalCents: number;
  installments: number;
  startMonth: string;
  method: CommonSplitMethod;
}

/**
 * Splits an extraordinary fee among units (equal or by m²), then each unit's share into monthly
 * installments, billed to the contracts living in the unit that month. Vacant months stay unbilled.
 */
export function planFee(request: FeeRequest, units: readonly CommonSplitUnit[], spans: readonly OccupancySpan[]): FeePlan {
  const split = splitCommonCharge(request.totalCents / 100, request.method, units);
  if (!split.ok) return split;

  const unitInstallments = split.shares.map((share) => ({ share, parts: installmentCents(share.cents, request.installments) }));
  const installments = Array.from({ length: request.installments }, (_, index) => {
    const month = shiftMonth(request.startMonth, index);
    const occupants = spans.filter((span) => activeInMonth(span, month));
    const shares = unitInstallments.map(({ share, parts }) => ({ ...share, cents: parts[index] }));
    return { index: index + 1, month, charges: chargesForShares(shares, occupants) };
  });
  const billedCents = installments.reduce((sum, installment) => sum + installment.charges.reduce((acc, charge) => acc + charge.cents, 0), 0);
  return { ok: true, installments, billedCents, unbilledCents: request.totalCents - billedCents };
}

export interface LedgerCharge {
  tenantId: string;
  cents: number;
  dueDate: string;
  fundId: string | null;
}

/**
 * Cents collected per fund: each tenant's approved payments settle their charges oldest due date first,
 * and the part covering a fund's charges counts as collected by that fund.
 */
export function collectedByFund(charges: readonly LedgerCharge[], paidCentsByTenant: ReadonlyMap<string, number>): Map<string, number> {
  const byTenant = new Map<string, { amount: number; dueDate: string; fundId: string | null }[]>();
  for (const charge of charges) {
    const list = byTenant.get(charge.tenantId) ?? [];
    list.push({ amount: charge.cents, dueDate: charge.dueDate, fundId: charge.fundId });
    byTenant.set(charge.tenantId, list);
  }

  const collected = new Map<string, number>();
  for (const [tenantId, list] of byTenant) {
    for (const { charge, unpaid } of allocatePayments(list, paidCentsByTenant.get(tenantId) ?? 0)) {
      if (charge.fundId === null) continue;
      collected.set(charge.fundId, (collected.get(charge.fundId) ?? 0) + charge.amount - unpaid);
    }
  }
  return collected;
}
