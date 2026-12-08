export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { runReminderEngine, todayStr } from '@/lib/notifications/reminder-engine';
import { generateRentCharges } from '@/lib/finance/generate-rent-charges';
import { assertServerEnv, env } from '@/lib/env';
import { log } from '@/lib/log';
import { notifyExpiringPolicies } from '@/lib/insurance/reminders';
import { limaToday } from '@/lib/document-expirations/status';

/**
 * POST /api/cron/reminders
 * Called by a Cloudflare Cron Trigger (src/lib/cron/schedule.ts).
 * Auth: Authorization: Bearer {CRON_SECRET} (constant-time compare)
 * No user session — uses Drizzle ORM directly (W6 migration complete).
 * Idempotent: dedup via reminders table.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  // Constant-time secret comparison (prevent timing attacks).
  const authHeader = request.headers.get('authorization') ?? '';
  const cronSecret = assertServerEnv('CRON_SECRET', 'cron reminders');
  const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8');
  const actual = Buffer.from(authHeader, 'utf8');

  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    log.warn('[cron/reminders] unauthorized attempt');
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Invalid secret' } }, { status: 401 });
  }

  try {
    const rentChargesCreated = await generateRentCharges(todayStr());
    const siteUrl = env.NEXT_PUBLIC_SITE_URL;
    const results = await runReminderEngine(siteUrl);
    const insuranceNotices = await notifyExpiringPolicies(limaToday()).catch((e: Error) => {
      log.warn('[cron/reminders] insurance notices failed', { error: e.message });
      return 0;
    });

    const totalSent = results.reduce((s, r) => s + r.remindersSent, 0);
    const totalFailed = results.reduce((s, r) => s + r.remindersFailed, 0);

    log.info('[cron/reminders] run complete', {
      orgs: results.length,
      rentChargesCreated,
      totalSent,
      totalFailed,
      insuranceNotices,
    });

    return NextResponse.json({ status: 'ok', orgs: results.length, rentChargesCreated, totalSent, totalFailed, insuranceNotices });

  } catch (e) {
    // A10: fail-closed; no stack trace to response
    const msg = e instanceof Error ? e.message : 'unknown';
    log.error('[cron/reminders] exception', { error: msg });
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron failed' } }, { status: 500 });
  }
}
