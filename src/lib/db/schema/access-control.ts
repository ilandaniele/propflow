import { sql } from 'drizzle-orm';
import { sqliteTable, text, index, check } from 'drizzle-orm/sqlite-core';
import { id, ts } from './columns';
import { contracts, organizations, profiles, tenants, units } from './core';

export const accessEntries = sqliteTable('access_entries', {
  id:         id(),
  orgId:      text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  contractId: text('contract_id').references(() => contracts.id, { onDelete: 'set null' }),
  tenantId:   text('tenant_id').references(() => tenants.id, { onDelete: 'set null' }),
  unitId:     text('unit_id').references(() => units.id, { onDelete: 'set null' }),
  method:     text('method').notNull(),
  result:     text('result').notNull(),
  reason:     text('reason'),
  scannedBy:  text('scanned_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:  ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  index('idx_access_entries_org_created').on(t.orgId, t.createdAt),
  index('idx_access_entries_contract').on(t.contractId),
  check('access_entries_method_check', sql`method IN ('qr')`),
  check('access_entries_result_check', sql`result IN ('granted', 'denied')`),
]);
