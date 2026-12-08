import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, type AuthContext } from '@/lib/auth/guards';
import { Errors } from '@/lib/errors';
import { log } from '@/lib/log';
import { actionRateLimit } from '@/lib/ratelimit';
import { getSignedUrl } from '@/lib/storage/index';
import { isSafeOrgScopedPath } from '@/lib/storage/path';
import { CONCIERGE_BUCKET } from './files';

const SIGNED_URL_TTL_SECONDS = 300;
const IdParam = z.string().uuid();

/** Shared GET handler: auth, rate limit, id check, org-scoped key lookup, short-lived signed redirect. */
export async function serveConciergeFile(
  rawId: string,
  findKey: (ctx: AuthContext, id: string) => Promise<string | null>,
): Promise<NextResponse> {
  let ctx: AuthContext;
  try { ctx = await requireUser(); } catch {
    return NextResponse.json(Errors.UNAUTHORIZED(), { status: 401 });
  }
  if (!actionRateLimit(`concierge-file:${ctx.userId}`, 60, 60_000).success) {
    return NextResponse.json(Errors.RATE_LIMITED(), { status: 429 });
  }

  const parsed = IdParam.safeParse(rawId);
  const key = parsed.success ? await findKey(ctx, parsed.data) : null;
  if (!key || !isSafeOrgScopedPath(key, ctx.orgId)) {
    return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }

  try {
    const response = NextResponse.redirect(await getSignedUrl(CONCIERGE_BUCKET, key, SIGNED_URL_TTL_SECONDS), 302);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } catch (error) {
    log.error('concierge.file_url_failed', { err: error instanceof Error ? error.message : String(error) });
    return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }
}
