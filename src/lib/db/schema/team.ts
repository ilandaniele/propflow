import { sql } from 'drizzle-orm';
import { sqliteTable, text, index, uniqueIndex, check } from 'drizzle-orm/sqlite-core';
import { id, ts } from './columns';
import { organizations, profiles } from './core';

export const teamInvitations = sqliteTable('team_invitations', {
  id:         id(),
  orgId:      text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  email:      text('email').notNull(),
  role:       text('role').notNull(),
  tokenHash:  text('token_hash').notNull(),
  invitedBy:  text('invited_by').references(() => profiles.id, { onDelete: 'set null' }),
  status:     text('status').notNull().default('pending'),
  expiresAt:  ts('expires_at').notNull(),
  acceptedAt: ts('accepted_at'),
  createdAt:  ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('team_invitations_token_hash_uidx').on(t.tokenHash),
  index('idx_team_invitations_org_status').on(t.orgId, t.status),
  index('idx_team_invitations_email_status').on(t.email, t.status),
  check('team_invitations_role_check', sql`role IN ('admin', 'finance', 'operations', 'viewer')`),
  check('team_invitations_status_check', sql`status IN ('pending', 'accepted', 'revoked')`),
]);
