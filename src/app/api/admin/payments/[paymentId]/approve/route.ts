/**
 * PATCH /api/admin/payments/[paymentId]/approve
 * Sets payment status to 'approved'.
 */

export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { eq, and, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { payments } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/auth/guards';
import { recordActivity } from '@/lib/activity/record';
import { scheduleReceiptNotice } from '@/lib/receipts/receipt-notice';

export async function PATCH(
  _request: NextRequest,
  { params }: { params: Promise<{ paymentId: string }> }
): Promise<NextResponse> {
  let ctx;
  try { ctx = await requireAdmin(); } catch {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Admin access required.' } }, { status: 401 });
  }

  const { paymentId } = await params;

  // Verify ownership
  const existing = await db
    .select({ id: payments.id, orgId: payments.orgId })
    .from(payments)
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, ctx.orgId)))
    .limit(1);

  if (existing.length === 0) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Payment not found.' } }, { status: 404 });
  }

  const result = await db
    .update(payments)
    .set({ status: 'approved', approvedAt: new Date() })
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, ctx.orgId), ne(payments.status, 'approved')))
    .returning({ id: payments.id });

  if (!result) {
    console.error('[api/admin/payments/approve PATCH] update returned no result');
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to approve payment.' } }, { status: 500 });
  }

  if (result.length > 0) {
    await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_approved', resourceType: 'payment', resourceId: paymentId });
    await scheduleReceiptNotice(ctx.orgId, paymentId);
  }

  return NextResponse.json({ success: true });
}
