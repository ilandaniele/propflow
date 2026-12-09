import { allocatePayments } from '@/lib/finance/aging';
import { toCents } from '@/lib/finance/common-charge-split';

const NEVER_DUE = '9999-12-31';

export interface SettlementCharge {
  id: string;
  amount: string;
  dueDate: string | null;
}

/** 'YYYY-MM-DD' of `now` on the Lima calendar, where the landlords live. */
export const limaToday = (now: Date): string => now.toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

/**
 * Ids among `affectedIds` that approved payments already cover, wholly or in part. Payments settle the
 * contract's charges oldest due date first, the same rule `splitOutstanding` and the aging report use.
 */
export function chargesCoveredByPayments(
  contractCharges: readonly SettlementCharge[],
  affectedIds: ReadonlySet<string>,
  approvedTotal: number,
): string[] {
  const dated = contractCharges.map((charge) => ({ id: charge.id, amount: toCents(Number(charge.amount)), dueDate: charge.dueDate ?? NEVER_DUE }));
  return allocatePayments(dated, toCents(approvedTotal))
    .filter(({ charge, unpaid }) => affectedIds.has(charge.id) && unpaid < charge.amount)
    .map(({ charge }) => charge.id);
}
