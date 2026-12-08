'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireStaff } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { mutationRateLimit } from '@/lib/ratelimit';
import { verifyAndLogAccess, type AccessCheck } from '@/lib/access-control/verify';

const VerifyAccessSchema = z.object({ code: z.string().trim().min(1).max(500) });

export async function verifyAccessCode(_prev: ActionResult<AccessCheck>, formData: FormData): Promise<ActionResult<AccessCheck>> {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'verify-access-code').success) return Errors.RATE_LIMITED();

  const parsed = VerifyAccessSchema.safeParse({ code: formData.get('code') });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const check = await verifyAndLogAccess(ctx.orgId, ctx.userId, parsed.data.code);
    revalidatePath('/dashboard/concierge/access');
    return ok(check);
  } catch (e) {
    log.error('[verifyAccessCode] failed', { error: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
}
