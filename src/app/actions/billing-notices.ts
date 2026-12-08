'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { MAX_DUE_REMINDER_DAYS } from '@/lib/notifications/billing-notice-plan';
import { saveBillingNoticeSettings as persistBillingNoticeSettings } from '@/lib/notifications/billing-notice-settings';

const BillingNoticeSettingsSchema = z.object({
  enabled: z.enum(['true', 'false']).transform((v) => v === 'true'),
  dueReminderDays: z.coerce.number().int().min(0).max(MAX_DUE_REMINDER_DAYS),
});

export async function saveBillingNoticeSettings(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'save-billing-notice-settings').success) return Errors.RATE_LIMITED();

  const parsed = BillingNoticeSettingsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  await persistBillingNoticeSettings(ctx.orgId, parsed.data);

  log.adminAction(ctx.userId, parsed.data.enabled ? 'enable_billing_notices' : 'update_billing_notice_settings', 'organization', ctx.orgId);
  revalidatePath('/dashboard/reminders');
  return ok(undefined);
}
