import { allocatePayments, daysBetween } from './aging';

export const LATE_FEE_KIND = 'late_fee';
export const LATE_FEE_MODES = ['rate', 'fixed'] as const;
export type LateFeeMode = (typeof LATE_FEE_MODES)[number];
export const LATE_FEE_PERIOD_DAYS = 30;

export interface LateFeePolicy {
  mode: LateFeeMode;
  monthlyRatePercent: number | null;
  fixedAmount: number | null;
  graceDays: number;
  capPercent: number | null;
}

export interface LedgerCharge {
  id: string;
  contractId: string;
  description: string;
  amount: number;
  dueDate: string;
  kind: string | null;
  lateFeeSourceChargeId: string | null;
  lateFeeSeq: number | null;
}

export interface AppliedLateFee {
  sourceChargeId: string;
  seq: number;
  amount: number;
}

export interface PlannedLateFee {
  sourceChargeId: string;
  contractId: string;
  seq: number;
  amount: string;
  description: string;
}

export interface LateFeePlanInput {
  policy: LateFeePolicy;
  charges: LedgerCharge[];
  paid: number;
  waived: AppliedLateFee[];
  today: string;
}

const toCents = (amount: number) => Math.round(amount * 100);

export function lateFeePeriod(dueDate: string, today: string, graceDays: number): number {
  const daysLate = daysBetween(dueDate, today);
  if (daysLate <= graceDays) return 0;
  return Math.floor((daysLate - graceDays - 1) / LATE_FEE_PERIOD_DAYS) + 1;
}

function appliedBySource(input: LateFeePlanInput): Map<string, AppliedLateFee[]> {
  const live = input.charges.flatMap((charge) =>
    charge.lateFeeSourceChargeId && charge.lateFeeSeq
      ? [{ sourceChargeId: charge.lateFeeSourceChargeId, seq: charge.lateFeeSeq, amount: charge.amount }]
      : [],
  );
  const bySource = new Map<string, AppliedLateFee[]>();
  for (const fee of [...live, ...input.waived]) {
    bySource.set(fee.sourceChargeId, [...(bySource.get(fee.sourceChargeId) ?? []), fee]);
  }
  return bySource;
}

function feeCents(policy: LateFeePolicy, unpaidCents: number): number {
  if (policy.mode === 'fixed') return toCents(policy.fixedAmount ?? 0);
  return Math.round((unpaidCents * (policy.monthlyRatePercent ?? 0)) / 100);
}

function describe(policy: LateFeePolicy, seq: number, source: string): string {
  return policy.mode === 'fixed' ? `Recargo por mora: ${source}` : `Interés por mora (mes ${seq}): ${source}`;
}

export function planLateFees(input: LateFeePlanInput): PlannedLateFee[] {
  const { policy, today } = input;
  const applied = appliedBySource(input);
  const planned: PlannedLateFee[] = [];
  for (const { charge, unpaid } of allocatePayments(input.charges, input.paid)) {
    if (charge.kind === LATE_FEE_KIND || unpaid <= 0) continue;
    const seq = lateFeePeriod(charge.dueDate, today, policy.graceDays);
    const previous = applied.get(charge.id) ?? [];
    if (seq === 0 || previous.some((fee) => fee.seq === seq)) continue;
    if (policy.mode === 'fixed' && previous.length > 0) continue;
    const appliedSeq = policy.mode === 'fixed' ? 1 : seq;
    let cents = feeCents(policy, toCents(unpaid));
    if (policy.capPercent !== null) {
      const capCents = Math.round((toCents(charge.amount) * policy.capPercent) / 100);
      const usedCents = previous.reduce((sum, fee) => sum + toCents(fee.amount), 0);
      cents = Math.min(cents, capCents - usedCents);
    }
    if (cents <= 0) continue;
    planned.push({
      sourceChargeId: charge.id,
      contractId: charge.contractId,
      seq: appliedSeq,
      amount: (cents / 100).toFixed(2),
      description: describe(policy, appliedSeq, charge.description),
    });
  }
  return planned;
}
