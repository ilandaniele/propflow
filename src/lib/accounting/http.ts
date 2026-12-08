import { NextResponse } from 'next/server';
import type { z } from 'zod';
import { requireStaff, type AuthContext } from '@/lib/auth/guards';
import type { StaffAccess } from '@/lib/auth/permissions';
import { log } from '@/lib/log';
import { mutationRateLimit } from '@/lib/ratelimit';

export const jsonError = (status: number, code: string, message: string) =>
  NextResponse.json({ error: { code, message } }, { status });

export const invalid = () => jsonError(400, 'VALIDATION_ERROR', 'Invalid request.');

export const notFound = () => jsonError(404, 'NOT_FOUND', 'Not found.');

export const conflict = () => jsonError(409, 'CONFLICT', 'Code or posting role already used.');

export const periodClosed = (period: string) => jsonError(423, 'PERIOD_CLOSED', `Period ${period} is closed.`);

export async function financeRoute(
  access: StaffAccess,
  action: string,
  handler: (ctx: AuthContext) => Promise<NextResponse>,
): Promise<NextResponse> {
  let ctx: AuthContext;
  try {
    ctx = await requireStaff('finance', access);
  } catch (e) {
    return e instanceof Error && e.message === 'FORBIDDEN'
      ? jsonError(403, 'FORBIDDEN', 'Finance access required.')
      : jsonError(401, 'UNAUTHORIZED', 'Sign in required.');
  }
  if (!mutationRateLimit(ctx.userId, `accounting-${action}`).success) return jsonError(429, 'RATE_LIMITED', 'Too many requests.');
  try {
    return await handler(ctx);
  } catch (e) {
    log.error(`[api/admin/accounting/${action}] exception`, { error: e instanceof Error ? e.message : 'unknown' });
    return jsonError(500, 'INTERNAL_ERROR', 'Request failed.');
  }
}

export function parseQuery<S extends z.ZodType>(schema: S, url: string): z.infer<S> | null {
  const parsed = schema.safeParse(Object.fromEntries(new URL(url).searchParams));
  return parsed.success ? parsed.data : null;
}

export async function parseBody<S extends z.ZodType>(schema: S, request: Request): Promise<z.infer<S> | null> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  return parsed.success ? parsed.data : null;
}

export const csvResponse = (csv: string, filename: string) =>
  new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
    },
  });
