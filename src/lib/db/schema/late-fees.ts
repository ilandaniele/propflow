import { sqliteTable, text, integer, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, ts, money, bool } from './columns';
import { contracts, organizations, profiles, tenants } from './core';
import { charges } from './finance';

export const lateFeeSettings = sqliteTable('late_fee_settings', {
  orgId:              text('org_id').primaryKey().references(() => organizations.id, { onDelete: 'cascade' }),
  enabled:            bool('enabled').notNull().default(false),
  mode:               text('mode').notNull().default('rate'),
  monthlyRatePercent: money('monthly_rate_percent'),
  fixedAmount:        money('fixed_amount'),
  graceDays:          integer('grace_days').notNull().default(0),
  capPercent:         money('cap_percent'),
  updatedBy:          text('updated_by').references(() => profiles.id, { onDelete: 'set null' }),
  updatedAt:          ts('updated_at').notNull().$defaultFn(() => new Date()),
}, () => [
  check('late_fee_settings_mode_check', sql`mode IN ('rate', 'fixed')`),
  check('late_fee_settings_rate_check', sql`mode <> 'rate' OR CAST(monthly_rate_percent AS REAL) > 0`),
  check('late_fee_settings_fixed_check', sql`mode <> 'fixed' OR CAST(fixed_amount AS REAL) > 0`),
  check('late_fee_settings_grace_check', sql`grace_days >= 0`),
]);

export const lateFeeWaivers = sqliteTable('late_fee_waivers', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  sourceChargeId: text('source_charge_id').notNull().references(() => charges.id, { onDelete: 'cascade' }),
  contractId:     text('contract_id').notNull().references(() => contracts.id, { onDelete: 'cascade' }),
  tenantId:       text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  seq:            integer('seq').notNull(),
  amount:         money('amount').notNull(),
  description:    text('description'),
  reason:         text('reason').notNull(),
  waivedBy:       text('waived_by').references(() => profiles.id, { onDelete: 'set null' }),
  waivedAt:       ts('waived_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('uq_late_fee_waivers_source_seq').on(t.sourceChargeId, t.seq),
  index('idx_late_fee_waivers_org_tenant').on(t.orgId, t.tenantId),
]);
