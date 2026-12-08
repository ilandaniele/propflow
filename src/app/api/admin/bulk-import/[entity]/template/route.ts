export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { buildTemplateCsv } from '@/lib/bulk-import/csv';
import { getImportDefinition } from '@/lib/bulk-import/registry';
import { errorResponse } from '@/lib/bulk-import/request';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ entity: string }> },
): Promise<NextResponse> {
  try { await requireAdmin(); } catch {
    return errorResponse(401, 'UNAUTHORIZED');
  }

  const { entity } = await params;
  const definition = getImportDefinition(entity);
  if (!definition) return errorResponse(404, 'NOT_FOUND');

  return new NextResponse(`﻿${buildTemplateCsv(definition.columns, definition.example)}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${entity}-template.csv"`,
      'Cache-Control': 'private, no-store',
    },
  });
}
