import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { billingNoticeSettings } from '@/lib/db/schema';
import { DEFAULT_DUE_REMINDER_DAYS } from './billing-notice-plan';

export interface BillingNoticeSettingsValues {
  enabled: boolean;
  dueReminderDays: number;
}

/** Notices are off until an admin turns them on, so an org without a row is disabled. */
export async function getBillingNoticeSettings(orgId: string): Promise<BillingNoticeSettingsValues> {
  const rows = await db
    .select({ enabled: billingNoticeSettings.enabled, days: billingNoticeSettings.dueReminderDays })
    .from(billingNoticeSettings)
    .where(eq(billingNoticeSettings.orgId, orgId))
    .limit(1);
  return { enabled: rows[0]?.enabled ?? false, dueReminderDays: rows[0]?.days ?? DEFAULT_DUE_REMINDER_DAYS };
}

export async function getDueReminderDays(orgId: string): Promise<number> {
  return (await getBillingNoticeSettings(orgId)).dueReminderDays;
}

/** `enabledAt` is stamped when notices go from off to on (and cleared when off), so re-enabling never backfills. */
export async function saveBillingNoticeSettings(orgId: string, values: BillingNoticeSettingsValues, now: Date = new Date()): Promise<void> {
  const [current] = await db
    .select({ enabled: billingNoticeSettings.enabled, enabledAt: billingNoticeSettings.enabledAt })
    .from(billingNoticeSettings)
    .where(eq(billingNoticeSettings.orgId, orgId))
    .limit(1);
  const enabledAt = !values.enabled ? null : current?.enabled && current.enabledAt ? current.enabledAt : now;
  const row = { enabled: values.enabled, enabledAt, dueReminderDays: values.dueReminderDays, updatedAt: now };
  await db.insert(billingNoticeSettings).values({ orgId, ...row })
    .onConflictDoUpdate({ target: billingNoticeSettings.orgId, set: row });
}
