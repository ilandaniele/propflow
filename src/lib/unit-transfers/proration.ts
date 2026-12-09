import { allocateCents, centsToAmount, toCents } from '@/lib/finance/common-charge-split';
import { monthBounds } from '@/lib/finance/utility-split';

export interface DaySplit {
  fromDays: number;
  toDays: number;
}

export interface TransferableCharge {
  id: string;
  period: string | null;
  dueDate?: string | null;
  amount: string;
}

export interface ChargeSplit {
  id: string;
  fromAmount: string;
  toAmount: string;
}

export interface ChargeTransferPlan {
  split: ChargeSplit[];
  move: string[];
}

/**
 * Days before the delivery date stay with the previous holder; the delivery day onward goes to the new one.
 * When the holder's contract began inside the delivery month, its days count from the start date, not the 1st.
 */
export function deliverySplit(deliveryDate: string, contractStartDate?: string): DaySplit {
  const month = deliveryDate.slice(0, 7);
  const { days } = monthBounds(month);
  const deliveryDay = Number(deliveryDate.slice(8, 10));
  const startDay = contractStartDate?.startsWith(month) ? Number(contractStartDate.slice(8, 10)) : 1;
  return { fromDays: deliveryDay - startDay, toDays: days - deliveryDay + 1 };
}

export function splitCents(totalCents: number, { fromDays, toDays }: DaySplit): [number, number] {
  const [from, to] = allocateCents(totalCents, [fromDays, toDays]);
  return [from, to];
}

export function previousDay(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/** The month a charge belongs to: its period, or its due date when it has no period. */
export const chargeMonth = (charge: Pick<TransferableCharge, 'period' | 'dueDate'>): string | undefined =>
  (charge.period ?? charge.dueDate)?.slice(0, 7);

/** A transferred charge falls due no earlier than the delivery: the new party never owes something already overdue. */
export const bumpDueDate = (dueDate: string | null, deliveryDate: string): string | null =>
  dueDate && dueDate < deliveryDate ? deliveryDate : dueDate;

export function planChargeTransfer(
  charges: readonly TransferableCharge[],
  deliveryDate: string,
  contractStartDate?: string,
): ChargeTransferPlan {
  const deliveryMonth = deliveryDate.slice(0, 7);
  const days = deliverySplit(deliveryDate, contractStartDate);
  const plan: ChargeTransferPlan = { split: [], move: [] };
  for (const charge of charges) {
    const month = chargeMonth(charge);
    if (!month || month < deliveryMonth) continue;
    if (month > deliveryMonth) {
      plan.move.push(charge.id);
      continue;
    }
    const [from, to] = splitCents(toCents(Number(charge.amount)), days);
    if (from === 0) plan.move.push(charge.id);
    else if (to > 0) plan.split.push({ id: charge.id, fromAmount: centsToAmount(from), toAmount: centsToAmount(to) });
  }
  return plan;
}
