import { computeAging } from './aging';

export interface OutstandingCharge {
  amount: number;
  dueDate: string | null;
}

export interface OutstandingSplit {
  /** unpaid and past due, `dueDate < today`. */
  overdue: number;
  /** unpaid and due today or later, or with no due date at all. */
  upcoming: number;
}

const NEVER_DUE = '9999-12-31';
const CONTRACT_KEY = 'contract';
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Splits what a contract still owes into overdue / upcoming. Approved payments
 * settle the oldest due date first (same rule as the aging report). A charge
 * without a due date inherits `fallbackDueDate`, then counts as upcoming.
 */
export function splitOutstanding(
  charges: OutstandingCharge[],
  paid: number,
  today: string,
  fallbackDueDate: string | null,
): OutstandingSplit {
  const dated = charges.map((charge) => ({
    tenantId: CONTRACT_KEY,
    amount: charge.amount,
    dueDate: charge.dueDate ?? fallbackDueDate ?? NEVER_DUE,
  }));
  const overdue = computeAging(dated, new Map([[CONTRACT_KEY, paid]]), today)[0]?.total ?? 0;
  const owed = Math.max(charges.reduce((sum, charge) => sum + charge.amount, 0) - paid, 0);
  return { overdue, upcoming: round2(Math.max(owed - overdue, 0)) };
}
