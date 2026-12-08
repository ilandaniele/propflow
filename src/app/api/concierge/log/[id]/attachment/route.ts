export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import type { NextRequest, NextResponse } from 'next/server';
import { canAccess } from '@/lib/auth/permissions';
import { serveConciergeFile } from '@/lib/concierge/file-route';
import { findLogAttachment } from '@/lib/concierge/queries';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return serveConciergeFile((await params).id, async (ctx, id) => {
    if (ctx.role !== 'admin' || !canAccess(ctx.staffRole, 'operations', 'read')) return null;
    return (await findLogAttachment(ctx.orgId, id))?.key ?? null;
  });
}
