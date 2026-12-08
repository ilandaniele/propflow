import { sqliteTable, text, integer, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, ts, dateStr } from './columns';
import { organizations, profiles, properties } from './core';

export const funds = sqliteTable('funds', {
  id:         id(),
  orgId:      text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  propertyId: text('property_id').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  name:       text('name').notNull(),
  kind:       text('kind').notNull(),
  rule:       text('rule').notNull(),
  percentBp:  integer('percent_bp'),
  createdBy:  text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:  ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:  ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('uq_funds_org_property_name').on(t.orgId, t.propertyId, t.name),
  index('idx_funds_org_created').on(t.orgId, t.createdAt),
  check('funds_kind_check', sql`kind IN ('reserve', 'works')`),
  check('funds_rule_check', sql`rule IN ('percent', 'installments')`),
  check('funds_percent_check', sql`(rule = 'percent' AND percent_bp BETWEEN 1 AND 10000) OR (rule = 'installments' AND percent_bp IS NULL)`),
]);

export const fundBillings = sqliteTable('fund_billings', {
  id:           id(),
  orgId:        text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  fundId:       text('fund_id').notNull().references(() => funds.id, { onDelete: 'restrict' }),
  kind:         text('kind').notNull(),
  description:  text('description').notNull(),
  period:       dateStr('period').notNull(),
  installments: integer('installments').notNull().default(1),
  totalCents:   integer('total_cents').notNull(),
  method:       text('method'),
  createdBy:    text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:    ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('uq_fund_billings_fund_kind_period_description').on(t.fundId, t.kind, t.period, t.description),
  index('idx_fund_billings_org').on(t.orgId),
  check('fund_billings_kind_check', sql`kind IN ('contribution', 'fee')`),
  check('fund_billings_installments_check', sql`installments BETWEEN 1 AND 60`),
  check('fund_billings_total_check', sql`total_cents > 0`),
  check('fund_billings_method_check', sql`method IS NULL OR method IN ('equal', 'area')`),
]);
