import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, index, uniqueIndex, check } from 'drizzle-orm/sqlite-core';
import { id, ts, dateStr, bool } from './columns';
import { organizations, profiles } from './core';
import { ACCOUNT_TYPES, ENTRY_SOURCES, POSTING_ROLES } from '../../accounting/constants';

export { ACCOUNT_TYPES, ENTRY_SOURCES, POSTING_ROLES };

export const chartAccounts = sqliteTable('chart_accounts', {
  id:          id(),
  orgId:       text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  code:        text('code').notNull(),
  name:        text('name').notNull(),
  type:        text('type').notNull(),
  postingRole: text('posting_role'),
  active:      bool('active').notNull().default(true),
  createdAt:   ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:   ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('chart_accounts_org_code_uniq').on(t.orgId, t.code),
  uniqueIndex('chart_accounts_org_role_uniq').on(t.orgId, t.postingRole),
  check('chart_accounts_type_check', sql`type IN ('asset','liability','equity','income','expense')`),
  check('chart_accounts_role_check', sql`posting_role IS NULL OR posting_role IN ('cash','bank','income','expense')`),
]);

export const journalEntries = sqliteTable('journal_entries', {
  id:          id(),
  orgId:       text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  entryDate:   dateStr('entry_date').notNull(),
  period:      text('period').notNull(),
  sourceType:  text('source_type').notNull(),
  sourceId:    text('source_id'),
  fingerprint: text('fingerprint'),
  description: text('description').notNull(),
  currency:    text('currency').notNull().default('PEN'),
  createdBy:   text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:   ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('journal_entries_org_source_uniq').on(t.orgId, t.sourceType, t.sourceId),
  index('idx_journal_entries_org_period').on(t.orgId, t.period, t.entryDate),
  check('journal_entries_source_check', sql`source_type IN ('payment','expense','manual')`),
]);

export const journalLines = sqliteTable('journal_lines', {
  id:          id(),
  orgId:       text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  entryId:     text('entry_id').notNull().references(() => journalEntries.id, { onDelete: 'cascade' }),
  accountId:   text('account_id').notNull().references(() => chartAccounts.id, { onDelete: 'restrict' }),
  lineNo:      integer('line_no').notNull(),
  debitCents:  integer('debit_cents').notNull().default(0),
  creditCents: integer('credit_cents').notNull().default(0),
}, (t) => [
  index('idx_journal_lines_entry').on(t.entryId),
  index('idx_journal_lines_org_account').on(t.orgId, t.accountId),
  check('journal_lines_amount_check', sql`debit_cents >= 0 AND credit_cents >= 0 AND (debit_cents = 0) <> (credit_cents = 0)`),
]);
