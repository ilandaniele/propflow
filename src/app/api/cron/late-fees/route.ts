/**
 * POST /api/cron/late-fees
 * Charges late-payment interest or surcharges on overdue charges (src/lib/finance/generate-late-fees.ts).
 * Scheduled daily 05:00 Lima (10:00 UTC) by .github/workflows/cron-dispatch.yml.
 *
 * Auth: Authorization: Bearer {CRON_SECRET} (constant-time compare).
 * Idempotency: UNIQUE(late_fee_source_charge_id, late_fee_seq) on charges, plus late_fee_waivers.
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { generateLateFees } from '@/lib/finance/generate-late-fees';
import { limaToday } from '@/lib/document-expirations/status';
import { log } from '@/lib/log';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    log.warn('[cron/late-fees] CRON_SECRET not configured');
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron secret not configured' } }, { status: 503 });
  }

  const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8');
  const actual = Buffer.from(request.headers.get('authorization') ?? '', 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    log.warn('[cron/late-fees] unauthorized attempt');
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Invalid secret' } }, { status: 401 });
  }

  try {
    const lateFeesCreated = await generateLateFees(limaToday());
    log.info('[cron/late-fees] run complete', { lateFeesCreated });
    return NextResponse.json({ status: 'ok', lateFeesCreated });
  } catch (e) {
    log.error('[cron/late-fees] exception', { error: e instanceof Error ? e.message : 'unknown' });
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron failed' } }, { status: 500 });
  }
}
