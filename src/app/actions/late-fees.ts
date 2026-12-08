'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { isUniqueViolation } from '@/lib/db/errors';
import { closedPeriodError } from '@/lib/period-close/guard';
import { LateFeeSettingsSchema, WaiveLateFeeSchema } from '@/lib/schemas/late-fee';
import { saveLateFeeSettings as persistLateFeeSettings } from '@/lib/finance/late-fee-settings';
import { findLateFeeCharge, waiveLateFeeCharge } from '@/lib/finance/late-fee-waivers';

export async function saveLateFeeSettings(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'save-late-fee-settings').success) return Errors.RATE_LIMITED();

  const parsed = LateFeeSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  await persistLateFeeSettings(ctx.orgId, ctx.profile.id, parsed.data);

  log.adminAction(ctx.userId, 'save_late_fee_settings', 'organization', ctx.orgId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'late_fee_settings_updated', resourceType: 'organization', resourceId: ctx.orgId });
  revalidatePath('/dashboard/finance/aging');
  return ok(undefined);
}

export async function waiveLateFee(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'waive-late-fee').success) return Errors.RATE_LIMITED();

  const parsed = WaiveLateFeeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const charge = await findLateFeeCharge(ctx.orgId, parsed.data.charge_id);
  if (!charge) return Errors.NOT_FOUND();

  const closed = await closedPeriodError(ctx.orgId, [charge.dueDate]);
  if (closed) return closed;

  try {
    await waiveLateFeeCharge(ctx.orgId, charge, ctx.profile.id, parsed.data.reason);
  } catch (e) {
    if (isUniqueViolation(e)) return Errors.CONFLICT('Late fee already waived');
    throw e;
  }

  log.adminAction(ctx.userId, 'waive_late_fee', 'charge', charge.id);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'late_fee_waived', resourceType: 'charge', resourceId: charge.id, summary: parsed.data.reason });
  revalidatePath(`/dashboard/tenants/${charge.tenantId}`);
  revalidatePath('/dashboard/finance/aging');
  return ok(undefined);
}
