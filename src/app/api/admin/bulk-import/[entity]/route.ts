export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { log } from '@/lib/log';
import { errorResponse, readImportRequest } from '@/lib/bulk-import/request';
import { commitImport, planImport } from '@/lib/bulk-import/runner';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ entity: string }> },
): Promise<NextResponse> {
  const { entity } = await params;
  const input = await readImportRequest(request, entity);
  if (input instanceof NextResponse) return input;

  const plan = await planImport(input.definition, input.rows, input.orgId);
  try {
    await commitImport(input.definition, plan.writes, input.orgId);
  } catch (error) {
    log.error('bulk_import.commit_failed', { entity, orgId: input.orgId, error: String(error) });
    return errorResponse(500, 'IMPORT_FAILED');
  }

  log.adminAction(input.userId, 'bulk_import', entity);
  return NextResponse.json({ rows: plan.rows.filter((row) => row.action === 'error'), summary: plan.summary });
}
