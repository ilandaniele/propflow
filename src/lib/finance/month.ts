export const formatAmount = (currency: string, value: number) =>
  new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(value);

export function shiftMonth(month: string, delta: number) {
  const [year, monthIndex] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthIndex - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** 'YYYY-MM' of `now` in UTC, the Worker runtime's calendar (same as `isCurrentMonth`). */
export const currentMonth = (now: Date) => now.toISOString().slice(0, 7);

/** Half-open 'YYYY-MM-DD' range [start, end) covering `month`, for TEXT date columns. */
export function monthBounds(month: string) {
  return { start: `${month}-01`, end: `${shiftMonth(month, 1)}-01` };
}
