export const DEFAULT_DUE_REMINDER_DAYS = 3;
export const MAX_DUE_REMINDER_DAYS = 15;
/** Charges created this long ago or earlier no longer get an "issued" notice. */
export const ISSUED_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;

export type BillingNoticeKind = 'charge_issued' | 'payment_due' | 'payment_confirmed';
export type BillingNoticeChannel = 'whatsapp' | 'email';

export interface NoticeRecipient {
  email: string | null;
  whatsappPhone: string | null;
  whatsappOptIn: boolean;
  /** null when the tenant has no preferences row (opted in by default). */
  paymentDueEmail: boolean | null;
}

/** WhatsApp when the tenant opted in, otherwise email unless opted out of payment mail. */
export function pickNoticeChannel(r: NoticeRecipient): BillingNoticeChannel | null {
  if (r.whatsappPhone && r.whatsappOptIn) return 'whatsapp';
  if (r.email && r.paymentDueEmail !== false) return 'email';
  return null;
}

/** 'YYYY-MM-DD' plus `days`, in UTC. */
export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True when the due date falls between today and today + `days`, both inclusive. */
export function isWithinDueWindow(dueDate: string | null, today: string, days: number): boolean {
  return dueDate !== null && dueDate >= today && dueDate <= addDaysIso(today, days);
}
