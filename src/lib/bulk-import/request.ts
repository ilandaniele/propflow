import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { parseImportCsv, type CsvRow } from './csv';
import { getImportDefinition } from './registry';
import { BULK_IMPORT_MAX_BYTES, type EntityDefinition } from './types';

export interface ImportRequest {
  orgId: string;
  userId: string;
  definition: EntityDefinition<unknown>;
  rows: CsvRow[];
}

export const errorResponse = (status: number, code: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error: { code, ...extra } }, { status });

/** Auth, entity lookup, rate limit and CSV parsing shared by the check and import endpoints. */
export async function readImportRequest(request: Request, entity: string): Promise<ImportRequest | NextResponse> {
  let ctx;
  try { ctx = await requireAdmin(); } catch {
    return errorResponse(401, 'UNAUTHORIZED');
  }

  const definition = getImportDefinition(entity);
  if (!definition) return errorResponse(404, 'NOT_FOUND');
  if (!mutationRateLimit(ctx.userId, `bulk-import:${entity}`).success) return errorResponse(429, 'RATE_LIMITED');

  const file = await request.formData().then((form) => form.get('file')).catch(() => null);
  if (!(file instanceof File) || file.size === 0) return errorResponse(400, 'MISSING_FILE');
  if (file.size > BULK_IMPORT_MAX_BYTES) return errorResponse(400, 'FILE_TOO_LARGE');

  const parsed = parseImportCsv(await file.text(), definition.requiredColumns);
  if (!parsed.ok) return errorResponse(400, parsed.code, 'columns' in parsed ? { columns: parsed.columns } : {});

  return { orgId: ctx.orgId, userId: ctx.userId, definition, rows: parsed.rows };
}
