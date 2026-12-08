const DISPLAY_TIME_ZONE = 'America/Lima';
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

type DateInput = string | Date | number | null | undefined;

const partsFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function limaParts(date: Date): Record<string, string> {
  return Object.fromEntries(partsFormatter.formatToParts(date).map((part) => [part.type, part.value]));
}

export function formatDate(value: DateInput): string {
  if (typeof value === 'string') {
    const dateOnly = DATE_ONLY.exec(value);
    if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  }
  const date = toDate(value);
  if (!date) return '';
  const { day, month, year } = limaParts(date);
  return `${day}/${month}/${year}`;
}

export function formatDateTime(value: DateInput): string {
  const date = toDate(value);
  if (!date) return '';
  const { day, month, year, hour, minute } = limaParts(date);
  return `${day}/${month}/${year} ${hour}:${minute}`;
}
