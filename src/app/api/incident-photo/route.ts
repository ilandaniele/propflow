import { NextRequest, NextResponse } from 'next/server';
import { canStaffRead, requireUser } from '@/lib/auth/guards';
import { getSignedUrl } from '@/lib/storage/index';
import { isSafeOrgScopedPath } from '@/lib/storage/path';
import { z } from 'zod';
import { tenantOwnsIncidentPhoto } from '@/lib/incidents/ownership';

const QuerySchema = z.object({
  path: z.string().min(1).max(500),
});

export async function GET(request: NextRequest) {
  let ctx;
  try { ctx = await requireUser(); } catch {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, { status: 401 });
  }
  if (!canStaffRead(ctx, 'operations')) {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Access denied' } }, { status: 403 });
  }

  const searchParams = Object.fromEntries(request.nextUrl.searchParams);
  const parsed = QuerySchema.safeParse(searchParams);

  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid path' } }, { status: 400 });
  }

  const storagePath = parsed.data.path;

  // Path must be a clean {org_id}/{incident_id}/{file} scoped to the caller's org
  // (rejects .. and prefix tricks — AC8: orgId isolation, ASVS V12.3.1).
  if (!isSafeOrgScopedPath(storagePath, ctx.orgId)) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } }, { status: 404 });
  }
  if (ctx.role === 'tenant' && !(await tenantOwnsIncidentPhoto(ctx.orgId, ctx.userId, storagePath))) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } }, { status: 404 });
  }

  // Generate signed URL via R2 storage lib (AC1: no supabase.storage calls)
  try {
    const signedUrl = await getSignedUrl('incident-photos', storagePath, 3600);
    return NextResponse.json({ signedUrl });
  } catch {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Photo not found' } }, { status: 404 });
  }
}
