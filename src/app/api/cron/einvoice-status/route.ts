/**
 * POST /api/cron/einvoice-status
 * Hourly: syncs SII acceptance status of Chilean e-invoices still in 'sent' (OpenFactura).
 * Bounded by a wall-clock budget; documents whose lookups keep failing are dropped after 48 attempts.
 * Auth: Authorization: Bearer {CRON_SECRET}. Idempotent.
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextResponse, type NextRequest } from 'next/server';
import { cronAuthError } from '@/lib/cron/auth';
import { syncSiiStatuses } from '@/lib/einvoice/status-sync';
import { log } from '@/lib/log';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const denied = cronAuthError(request, 'einvoice-status');
  if (denied) return denied;

  try {
    const result = await syncSiiStatuses();
    log.info('[cron/einvoice-status] run complete', result);
    return NextResponse.json({ status: 'ok', ...result });
  } catch (e) {
    log.error('[cron/einvoice-status] exception', { error: e instanceof Error ? e.name : 'unknown' });
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron failed' } }, { status: 500 });
  }
}
