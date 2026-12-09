import { sqliteTable, text, integer, real, index, uniqueIndex, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, ts } from './columns';
import { organizations, profiles, properties, units } from './core';
import { documents } from './ops';

export const assemblies = sqliteTable('assemblies', {
  id:                 id(),
  orgId:              text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  propertyId:         text('property_id').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  createdBy:          text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  title:              text('title').notNull(),
  scheduledAt:        ts('scheduled_at').notNull(),
  meetingUrl:         text('meeting_url'),
  quorumPercent:      integer('quorum_percent').notNull().default(50),
  status:             text('status').notNull().default('scheduled'),
  closedAt:           ts('closed_at'),
  /** Total voting weight of the property, frozen when the assembly closes. */
  totalWeight:        real('total_weight'),
  minutesDocumentId:  text('minutes_document_id').references(() => documents.id, { onDelete: 'set null' }),
  createdAt:          ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  index('idx_assemblies_org_scheduled').on(t.orgId, t.scheduledAt),
  index('idx_assemblies_property').on(t.propertyId),
  check('assemblies_status_check', sql`status IN ('scheduled', 'open', 'closed')`),
  check('assemblies_quorum_check', sql`quorum_percent BETWEEN 1 AND 100`),
]);

export const assemblyAgendaItems = sqliteTable('assembly_agenda_items', {
  id:          id(),
  assemblyId:  text('assembly_id').notNull().references(() => assemblies.id, { onDelete: 'cascade' }),
  position:    integer('position').notNull(),
  title:       text('title').notNull(),
}, (t) => [
  index('idx_assembly_agenda_items_assembly').on(t.assemblyId, t.position),
]);

export const assemblyAttendance = sqliteTable('assembly_attendance', {
  id:          id(),
  orgId:       text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  assemblyId:  text('assembly_id').notNull().references(() => assemblies.id, { onDelete: 'cascade' }),
  unitId:      text('unit_id').notNull().references(() => units.id, { onDelete: 'cascade' }),
  /** Unit voting weight at check-in, so closed results do not follow later coefficient edits. */
  weight:      real('weight').notNull(),
  recordedBy:  text('recorded_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:   ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('idx_assembly_attendance_one_per_unit').on(t.assemblyId, t.unitId),
]);

export const assemblyVotes = sqliteTable('assembly_votes', {
  id:            id(),
  orgId:         text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  agendaItemId:  text('agenda_item_id').notNull().references(() => assemblyAgendaItems.id, { onDelete: 'cascade' }),
  unitId:        text('unit_id').notNull().references(() => units.id, { onDelete: 'cascade' }),
  /** Unit voting weight when the vote was cast. */
  weight:        real('weight').notNull(),
  choice:        text('choice').notNull(),
  profileId:     text('profile_id').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:     ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('idx_assembly_votes_one_per_unit').on(t.agendaItemId, t.unitId),
  check('assembly_votes_choice_check', sql`choice IN ('yes', 'no', 'abstain')`),
]);
