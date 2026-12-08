import { sql } from 'drizzle-orm';
import { sqliteTable, text, index, check } from 'drizzle-orm/sqlite-core';
import { id, ts, dateStr } from './columns';
import { organizations, profiles, properties, units } from './core';

export const packages = sqliteTable('packages', {
  id:               id(),
  orgId:            text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  unitId:           text('unit_id').notNull().references(() => units.id, { onDelete: 'cascade' }),
  carrier:          text('carrier').notNull(),
  description:      text('description'),
  photoPath:        text('photo_path'),
  receivedAt:       ts('received_at').notNull().$defaultFn(() => new Date()),
  receivedBy:       text('received_by').references(() => profiles.id, { onDelete: 'set null' }),
  pickedUpAt:       ts('picked_up_at'),
  pickedUpBy:       text('picked_up_by'),
  pickupRecordedBy: text('pickup_recorded_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:        ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:        ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  index('idx_packages_org_pending').on(t.orgId, t.pickedUpAt),
  index('idx_packages_unit').on(t.unitId),
]);

export const conciergeLogEntries = sqliteTable('concierge_log_entries', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  propertyId:     text('property_id').references(() => properties.id, { onDelete: 'set null' }),
  shift:          text('shift').notNull(),
  entryDate:      dateStr('entry_date').notNull(),
  body:           text('body').notNull(),
  attachmentPath: text('attachment_path'),
  attachmentName: text('attachment_name'),
  attachmentMime: text('attachment_mime'),
  createdBy:      text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:      ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  index('idx_concierge_log_org_date').on(t.orgId, t.entryDate),
  check('concierge_log_entries_shift_check', sql`shift IN ('morning', 'afternoon', 'night')`),
]);
