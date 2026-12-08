export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import type { NextRequest, NextResponse } from 'next/server';
import { canAccess } from '@/lib/auth/permissions';
import { serveConciergeFile } from '@/lib/concierge/file-route';
import { findPackagePhoto } from '@/lib/concierge/queries';
import { findTenantActiveUnit } from '@/lib/visitors/queries';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return serveConciergeFile((await params).id, async (ctx, id) => {
    if (ctx.role === 'tenant') {
      const unit = await findTenantActiveUnit(ctx.orgId, ctx.userId);
      return unit ? findPackagePhoto(ctx.orgId, id, unit.unitId) : null;
    }
    return canAccess(ctx.staffRole, 'operations', 'read') ? findPackagePhoto(ctx.orgId, id) : null;
  });
}
