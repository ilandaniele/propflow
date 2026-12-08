import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { log } from '@/lib/log';

/** Error response when the request lacks `Authorization: Bearer {CRON_SECRET}`, or null when authorized. */
export function cronAuthError(request: NextRequest, job: string): NextResponse | null {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    log.warn(`[cron/${job}] CRON_SECRET not configured`);
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: 'Cron secret not configured' } }, { status: 503 });
  }
  const expected = Buffer.from(`Bearer ${cronSecret}`, 'utf8');
  const actual = Buffer.from(request.headers.get('authorization') ?? '', 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    log.warn(`[cron/${job}] unauthorized attempt`);
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Invalid secret' } }, { status: 401 });
  }
  return null;
}
