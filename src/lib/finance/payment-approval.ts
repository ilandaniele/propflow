import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { asBatch, chunk } from '@/lib/db/batch';
import { payments } from '@/lib/db/schema';

export function isSelectableStatus(status: string): boolean {
  return status === 'pending' || status === 'under_review';
}

/** D1 binds at most 100 parameters per statement; leave room for the org and status filters. */
const IDS_PER_STATEMENT = 90;

export async function findOrgPaymentsByIds(orgId: string, paymentIds: string[]) {
  const parts = await Promise.all(chunk(paymentIds, IDS_PER_STATEMENT).map((ids) =>
    db
      .select({ id: payments.id, paidAt: payments.paidAt })
      .from(payments)
      .where(and(eq(payments.orgId, orgId), inArray(payments.id, ids))),
  ));
  return parts.flat();
}

/** One atomic batch; returns the ids that actually moved to approved. */
export async function approvePaymentsByIds(orgId: string, paymentIds: string[], approvedBy: string): Promise<string[]> {
  const now = new Date();
  const batch = asBatch(chunk(paymentIds, IDS_PER_STATEMENT).map((ids) =>
    db
      .update(payments)
      .set({ status: 'approved', approvedBy, approvedAt: now, updatedAt: now })
      .where(and(eq(payments.orgId, orgId), inArray(payments.id, ids), ne(payments.status, 'approved')))
      .returning({ id: payments.id }),
  ));
  if (!batch) return [];
  const results = (await db.batch(batch)) as Array<Array<{ id: string }>>;
  return results.flat().map((row) => row.id);
}
