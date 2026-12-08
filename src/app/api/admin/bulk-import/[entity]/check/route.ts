export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { readImportRequest } from '@/lib/bulk-import/request';
import { planImport } from '@/lib/bulk-import/runner';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ entity: string }> },
): Promise<NextResponse> {
  const input = await readImportRequest(request, (await params).entity);
  if (input instanceof NextResponse) return input;

  const plan = await planImport(input.definition, input.rows, input.orgId);
  return NextResponse.json({ rows: plan.rows, summary: plan.summary });
}
