import crypto from 'crypto';
import { and, desc, eq, gt, sql, type SQL } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { organizations, profiles, staffRoles, teamInvitations, users } from '@/lib/db/schema';
import { insertWhere } from '@/lib/db/insert-where';
import { sha256 } from '@/lib/crypto/hash';
import { isStaffRole } from '@/lib/auth/permissions';
import { maskEmail } from '@/lib/mask-email';
import type { TeamRoleInput } from '@/lib/schemas/team';

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface PendingInvitation {
  id: string;
  email: string;
  role: TeamRoleInput;
  expiresAt: Date;
}

export interface InvitationToAccept {
  id: string;
  orgId: string;
  email: string;
  role: TeamRoleInput;
}

export interface JoiningUser {
  id: string;
  email: string;
  name: string | null;
}

const pendingAndValid = () => and(eq(teamInvitations.status, 'pending'), gt(teamInvitations.expiresAt, new Date()));

/** True when a user with this email already has a profile in the org. */
export async function isOrgMemberByEmail(orgId: string, email: string): Promise<boolean> {
  const rows = await db
    .select({ id: profiles.id })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(eq(users.email, email), eq(profiles.orgId, orgId)))
    .limit(1);
  return rows.length > 0;
}

/** Revokes earlier pending invitations for the same org+email and stores a new one. Returns the raw token (never persisted). */
export async function createTeamInvitation(input: { orgId: string; email: string; role: TeamRoleInput; invitedBy: string }) {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  await db.batch([
    db.update(teamInvitations)
      .set({ status: 'revoked' })
      .where(and(eq(teamInvitations.orgId, input.orgId), eq(teamInvitations.email, input.email), eq(teamInvitations.status, 'pending'))),
    db.insert(teamInvitations).values({ ...input, tokenHash: sha256(rawToken), expiresAt }),
  ]);
  return { rawToken, expiresAt };
}

export async function revokeTeamInvitation(orgId: string, invitationId: string): Promise<boolean> {
  const rows = await db
    .update(teamInvitations)
    .set({ status: 'revoked' })
    .where(and(eq(teamInvitations.id, invitationId), eq(teamInvitations.orgId, orgId), eq(teamInvitations.status, 'pending')))
    .returning({ id: teamInvitations.id });
  return rows.length > 0;
}

export async function listPendingInvitations(orgId: string): Promise<PendingInvitation[]> {
  const rows = await db
    .select({ id: teamInvitations.id, email: teamInvitations.email, role: teamInvitations.role, expiresAt: teamInvitations.expiresAt })
    .from(teamInvitations)
    .where(and(eq(teamInvitations.orgId, orgId), pendingAndValid()))
    .orderBy(desc(teamInvitations.createdAt))
    .limit(100);
  return rows.map(toTyped);
}

export async function findInvitationByToken(rawToken: string): Promise<InvitationToAccept | null> {
  const rows = await db
    .select({ id: teamInvitations.id, orgId: teamInvitations.orgId, email: teamInvitations.email, role: teamInvitations.role })
    .from(teamInvitations)
    .where(and(eq(teamInvitations.tokenHash, sha256(rawToken)), pendingAndValid()))
    .limit(1);
  return rows[0] ? toTyped(rows[0]) : null;
}

/** Public preview for the accept page: masked email and org name only. */
export async function peekTeamInvitation(rawToken: string) {
  const rows = await db
    .select({ email: teamInvitations.email, role: teamInvitations.role, orgName: organizations.name })
    .from(teamInvitations)
    .innerJoin(organizations, eq(organizations.id, teamInvitations.orgId))
    .where(and(eq(teamInvitations.tokenHash, sha256(rawToken)), pendingAndValid()))
    .limit(1);
  const row = rows[0];
  return row ? { maskedEmail: maskEmail(row.email), orgName: row.orgName, role: toTyped(row).role } : null;
}

/** SQL guard: the invitation is still pending and unexpired (evaluated before it is marked accepted). */
const invitationStillOpen = (invitationId: string, nowMs: number) => sql`EXISTS (
  SELECT 1 FROM team_invitations WHERE id = ${invitationId} AND status = 'pending' AND expires_at > ${nowMs}
)`;

/** Statement that revokes pending invitations sent by a profile, applied only when `condition` holds (for atomic batches). */
export function revokeInvitationsInvitedByWhen(profileId: string, condition: SQL) {
  return db
    .update(teamInvitations)
    .set({ status: 'revoked' })
    .where(and(eq(teamInvitations.invitedBy, profileId), eq(teamInvitations.status, 'pending'), condition));
}

/**
 * Atomically creates the admin profile (plus staff role, plus the password user when `passwordHash` is given) and
 * marks the invitation accepted. Every insert is gated on the invitation still being open, so a burnt, revoked or
 * expired invitation creates nothing. Returns false in that case.
 */
export async function joinOrgFromInvitation(invitation: InvitationToAccept, user: JoiningUser, passwordHash?: string): Promise<boolean> {
  const now = new Date();
  const nowMs = now.getTime();
  const open = invitationStillOpen(invitation.id, nowMs);
  const createUser = passwordHash === undefined
    ? []
    : [insertWhere(users, { id: user.id, email: user.email, name: user.name, passwordHash }, open)];
  const createProfile = insertWhere(profiles, {
    id: user.id, userId: user.id, orgId: invitation.orgId, role: 'admin', fullName: user.name, email: user.email,
    createdAt: nowMs, updatedAt: nowMs,
  }, open);
  const assignRole = invitation.role === 'admin'
    ? []
    : [insertWhere(staffRoles, {
        id: crypto.randomUUID(), orgId: invitation.orgId, profileId: user.id, role: invitation.role,
        createdAt: nowMs, updatedAt: nowMs,
      }, open)];
  const markAccepted = db
    .update(teamInvitations)
    .set({ status: 'accepted', acceptedAt: now })
    .where(and(eq(teamInvitations.id, invitation.id), eq(teamInvitations.status, 'pending'), gt(teamInvitations.expiresAt, now)))
    .returning({ id: teamInvitations.id });

  const statements: BatchItem<'sqlite'>[] = [...createUser, createProfile, ...assignRole, markAccepted];
  const results = await db.batch(statements as [BatchItem<'sqlite'>, ...BatchItem<'sqlite'>[]]);
  const accepted = results[results.length - 1] as Array<{ id: string }>;
  return accepted.length > 0;
}

/** Google sign-up hook: joins the invitation proven by its token, only when it was sent to this (provider-verified) email. */
export async function acceptInvitationForGoogleUser(rawToken: string, user: JoiningUser): Promise<boolean> {
  const invitation = await findInvitationByToken(rawToken);
  if (!invitation || invitation.email.toLowerCase() !== user.email.toLowerCase()) return false;
  return joinOrgFromInvitation(invitation, user);
}

function toTyped<T extends { role: string }>(row: T): T & { role: TeamRoleInput } {
  return { ...row, role: isStaffRole(row.role) ? row.role : 'admin' };
}
