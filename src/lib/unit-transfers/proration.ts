import { allocateCents, centsToAmount, toCents } from '@/lib/finance/common-charge-split';
import { monthBounds } from '@/lib/finance/utility-split';

export interface DaySplit {
  fromDays: number;
  toDays: number;
}

export interface TransferableCharge {
  id: string;
  period: string | null;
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

/** Days before the delivery date stay with the previous holder; the delivery day onward goes to the new one. */
export function deliverySplit(deliveryDate: string): DaySplit {
  const { days } = monthBounds(deliveryDate.slice(0, 7));
  const fromDays = Number(deliveryDate.slice(8, 10)) - 1;
  return { fromDays, toDays: days - fromDays };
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

export function planChargeTransfer(charges: readonly TransferableCharge[], deliveryDate: string): ChargeTransferPlan {
  const deliveryMonth = deliveryDate.slice(0, 7);
  const days = deliverySplit(deliveryDate);
  const plan: ChargeTransferPlan = { split: [], move: [] };
  for (const charge of charges) {
    const month = charge.period?.slice(0, 7);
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
