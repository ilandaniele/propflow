import { sqliteTable, text, integer, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, ts } from './columns';
import { organizations, tenants } from './core';

/** Per-org billing notice options. A missing row means the defaults in `billing-notice-plan.ts`. */
export const billingNoticeSettings = sqliteTable('billing_notice_settings', {
  orgId:           text('org_id').primaryKey().references(() => organizations.id, { onDelete: 'cascade' }),
  dueReminderDays: integer('due_reminder_days').notNull().default(3),
  updatedAt:       ts('updated_at').notNull().$defaultFn(() => new Date()),
}, () => [
  check('billing_notice_settings_days_check', sql`due_reminder_days BETWEEN 0 AND 15`),
]);

/** One row per (org, kind, charge or payment): the idempotency ledger of resident billing notices. */
export const billingNotices = sqliteTable('billing_notices', {
  id:        id(),
  orgId:     text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  kind:      text('kind').notNull(),
  targetId:  text('target_id').notNull(),
  tenantId:  text('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
  channel:   text('channel'),
  status:    text('status').notNull().default('pending'),
  error:     text('error'),
  createdAt: ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt: ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('uq_billing_notices_org_kind_target').on(t.orgId, t.kind, t.targetId),
  index('idx_billing_notices_org_created').on(t.orgId, t.createdAt),
  check('billing_notices_kind_check', sql`kind IN ('charge_issued','payment_due','payment_confirmed')`),
  check('billing_notices_channel_check', sql`channel IS NULL OR channel IN ('whatsapp','email')`),
  check('billing_notices_status_check', sql`status IN ('pending','sent','failed','skipped')`),
]);
