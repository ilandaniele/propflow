import { recordActivity } from '@/lib/activity/record';
import { log } from '@/lib/log';
import { scheduleReceiptNotices } from '@/lib/receipts/receipt-notice';

/** Audit trail, activity feed and tenant receipt notices every payment approval path must emit. */
export async function recordPaymentsApproved(orgId: string, actorId: string, paymentIds: string[], summary?: string): Promise<void> {
  if (paymentIds.length === 0) return;
  for (const id of paymentIds) log.paymentApproved(actorId, id, orgId);
  await recordActivity(paymentIds.map((id) => ({ orgId, actorId, action: 'payment_approved' as const, resourceType: 'payment', resourceId: id, summary })));
  await scheduleReceiptNotices(orgId, paymentIds);
}
