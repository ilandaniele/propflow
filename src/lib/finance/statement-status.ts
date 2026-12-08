export const STATEMENT_SEND_STATUSES = ['pending', 'to_send', 'sent', 'error'] as const;
export type StatementSendStatus = (typeof STATEMENT_SEND_STATUSES)[number];

/**
 * Generation writes `'draft'` and imported rows can have null or free text.
 * Anything that is not an explicit status is shown as `pending`.
 */
export function normalizeSendStatus(raw: string | null | undefined): StatementSendStatus {
  return STATEMENT_SEND_STATUSES.find((status) => status === raw) ?? 'pending';
}

export const STATEMENT_STATUS_CLASSES: Record<StatementSendStatus, string> = {
  pending: 'bg-slate-100 text-slate-600',
  to_send: 'bg-amber-100 text-amber-700',
  sent: 'bg-green-100 text-green-700',
  error: 'bg-red-100 text-red-700',
};
