const DAY_MS = 86_400_000;
const WARN_DAYS = 3;
const OVERDUE_DAYS = 7;

export function daysWaiting(receivedAt: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - receivedAt.getTime()) / DAY_MS));
}

export function ageTone(days: number): 'default' | 'warning' | 'danger' {
  if (days >= OVERDUE_DAYS) return 'danger';
  if (days >= WARN_DAYS) return 'warning';
  return 'default';
}
