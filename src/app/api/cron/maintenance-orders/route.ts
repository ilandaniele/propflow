/**
 * POST /api/cron/maintenance-orders
 * Daily: creates a work order for every preventive plan task that is due.
 * Auth: Authorization: Bearer {CRON_SECRET}. Idempotent (one open order per task).
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextResponse, type NextRequest } from 'next/server';
import { cronAuthError } from '@/lib/cron/auth';
import { generateDueOrders } from '@/lib/maintenance/orders';
import { log } from '@/lib/log';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const denied = cronAuthError(request, 'maintenance-orders');
  if (denied) return denied;

  try {
    const { created } = await generateDueOrders(new Date().toISOString().slice(0, 10));
    log.info('[cron/maintenance-orders] run complete', { created });
    return NextResponse.json({ status: 'ok', created });
  } catch (e) {
    log.error('[cron/maintenance-orders] exception', { error: e instanceof Error ? e.message : 'unknown' });
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron failed' } }, { status: 500 });
  }
}
