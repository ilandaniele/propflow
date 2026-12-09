/**
 * GET /api/tenant-avatar?path=...
 * Returns a signed URL for a tenant avatar image (TTL 3600s).
 * Admin or owning tenant only.
 */

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { isTenantOrFullAdmin, requireUser } from '@/lib/auth/guards';
import { getSignedUrl } from '@/lib/storage/index';
import { isSafeOrgScopedPath } from '@/lib/storage/path';
import { Errors } from '@/lib/errors';
import { log } from '@/lib/log';
import { db } from '@/lib/db';
import { tenants } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';

export async function GET(request: NextRequest): Promise<NextResponse> {
  let ctx;
  try { ctx = await requireUser(); } catch {
    return NextResponse.json(Errors.UNAUTHORIZED(), { status: 401 });
  }
  if (!isTenantOrFullAdmin(ctx)) return NextResponse.json(Errors.FORBIDDEN(), { status: 403 });

  const path = request.nextUrl.searchParams.get('path');
  if (!isSafeOrgScopedPath(path, ctx.orgId)) {
    return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }
  if (ctx.role === 'tenant') {
    const own = await db
      .select({ id: tenants.id })
      .from(tenants)
      .where(and(eq(tenants.orgId, ctx.orgId), eq(tenants.profileId, ctx.userId), eq(tenants.photoUrl, path)))
      .limit(1);
    if (!own.length) return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }

  // Generate signed URL via R2 storage lib (AC1: no supabase.storage calls)
  try {
    const signedUrl = await getSignedUrl('tenant-avatars', path, 3600);
    return NextResponse.json({ signedUrl });
  } catch (err) {
    log.error('[tenant-avatar] signed URL failed', { error: String(err).slice(0, 100) });
    return NextResponse.json(Errors.NOT_FOUND(), { status: 404 });
  }
}
