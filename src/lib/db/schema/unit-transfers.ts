import { sqliteTable, text, index, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { createdAt, dateStr, id } from './columns';
import { contracts, organizations, profiles, tenants, units } from './core';

export const unitTransfers = sqliteTable('unit_transfers', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  unitId:         text('unit_id').notNull().references(() => units.id, { onDelete: 'cascade' }),
  fromContractId: text('from_contract_id').notNull().references(() => contracts.id, { onDelete: 'cascade' }),
  toContractId:   text('to_contract_id').notNull().references(() => contracts.id, { onDelete: 'cascade' }),
  fromTenantId:   text('from_tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  toTenantId:     text('to_tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  deliveryDate:   dateStr('delivery_date').notNull(),
  createdBy:      text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:      createdAt(),
}, (t) => [
  uniqueIndex('unit_transfers_from_contract_uniq').on(t.fromContractId),
  index('idx_unit_transfers_org_unit').on(t.orgId, t.unitId),
  index('idx_unit_transfers_org_from_tenant').on(t.orgId, t.fromTenantId),
]);
