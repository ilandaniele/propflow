import { sql } from 'drizzle-orm';
import { sqliteTable, text, index, uniqueIndex, check } from 'drizzle-orm/sqlite-core';
import { createdAt, id } from './columns';
import { organizations, profiles, properties, tenants } from './core';

export const COMMUNITY_ROLES = ['committee'] as const;
export type CommunityRole = (typeof COMMUNITY_ROLES)[number];

export const communityRoles = sqliteTable('community_roles', {
  id:         id(),
  orgId:      text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  tenantId:   text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
  propertyId: text('property_id').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  role:       text('role', { enum: COMMUNITY_ROLES }).notNull(),
  createdBy:  text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:  createdAt(),
}, (t) => [
  uniqueIndex('community_roles_tenant_property_role_uniq').on(t.tenantId, t.propertyId, t.role),
  index('idx_community_roles_org_property').on(t.orgId, t.propertyId),
  check('community_roles_role_check', sql`role IN ('committee')`),
]);
