export const LIMA_UTC_OFFSET = '-05:00';
const HOUR_MS = 3_600_000;

export type BookingRuleViolation = 'delinquent' | 'monthly_limit';

export function slotStartsAt(date: string, time: string): Date {
  return new Date(`${date}T${time}:00${LIMA_UTC_OFFSET}`);
}

export function canRevertCharge(bookedOn: string, startTime: string, cancelHours: number, now: Date): boolean {
  return now.getTime() <= slotStartsAt(bookedOn, startTime).getTime() - cancelHours * HOUR_MS;
}

export function bookingRuleViolation(input: {
  monthlyLimit: number | null;
  bookingsThisMonth: number;
  overdue: number;
}): BookingRuleViolation | null {
  if (input.overdue > 0) return 'delinquent';
  if (input.monthlyLimit !== null && input.bookingsThisMonth >= input.monthlyLimit) return 'monthly_limit';
  return null;
}

export function bookingChargeAmount(fee: string, deposit: string): string | null {
  const cents = Math.round(Number(fee) * 100) + Math.round(Number(deposit) * 100);
  return cents > 0 ? (cents / 100).toFixed(2) : null;
}
