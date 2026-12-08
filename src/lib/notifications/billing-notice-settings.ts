import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { billingNoticeSettings } from '@/lib/db/schema';
import { DEFAULT_DUE_REMINDER_DAYS } from './billing-notice-plan';

export async function getDueReminderDays(orgId: string): Promise<number> {
  const rows = await db
    .select({ days: billingNoticeSettings.dueReminderDays })
    .from(billingNoticeSettings)
    .where(eq(billingNoticeSettings.orgId, orgId))
    .limit(1);
  return rows[0]?.days ?? DEFAULT_DUE_REMINDER_DAYS;
}

export async function setDueReminderDays(orgId: string, dueReminderDays: number): Promise<void> {
  const updatedAt = new Date();
  await db.insert(billingNoticeSettings).values({ orgId, dueReminderDays, updatedAt })
    .onConflictDoUpdate({ target: billingNoticeSettings.orgId, set: { dueReminderDays, updatedAt } });
}
