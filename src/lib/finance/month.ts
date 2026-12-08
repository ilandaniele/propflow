export const formatAmount = (currency: string, value: number) =>
  new Intl.NumberFormat('es-PE', { style: 'currency', currency }).format(value);

export function shiftMonth(month: string, delta: number) {
  const [year, monthIndex] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, monthIndex - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const LIMA_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' });

/** 'YYYY-MM' of `now` on the Lima calendar (UTC-5), where the landlords live. */
export const currentMonth = (now: Date) => LIMA_DATE.format(now).slice(0, 7);

/** Half-open 'YYYY-MM-DD' range [start, end) covering `month`, for TEXT date columns. */
export function monthBounds(month: string) {
  return { start: `${month}-01`, end: `${shiftMonth(month, 1)}-01` };
}

/** True when 'YYYY-MM-DD' names a real calendar day (rejects 2026-02-31). */
export function isCalendarDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
