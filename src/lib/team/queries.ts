import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { profiles, sessions, staffRoles } from '@/lib/db/schema';
import { isStaffRole, type StaffRole } from '@/lib/auth/permissions';
import { insertWhere } from '@/lib/db/insert-where';
import { revokeApiKeysCreatedByWhen } from '@/lib/api-keys/queries';
import { unlinkProfileWhen } from '@/lib/owner-assistant/links';
import { revokeInvitationsInvitedByWhen } from './invitations';

export interface TeamMember {
  profileId: string;
  fullName: string | null;
  email: string | null;
  staffRole: StaffRole | null;
  deactivatedAt: Date | null;
}

export type TeamChangeResult = 'ok' | 'not_found' | 'last_owner';

export async function listTeam(orgId: string): Promise<TeamMember[]> {
  const rows = await db
    .select({
      profileId: profiles.id, fullName: profiles.fullName, email: profiles.email,
      staffRole: staffRoles.role, deactivatedAt: profiles.deactivatedAt,
    })
    .from(profiles)
    .leftJoin(staffRoles, eq(staffRoles.profileId, profiles.id))
    .where(and(eq(profiles.orgId, orgId), eq(profiles.role, 'admin')))
    .orderBy(asc(profiles.fullName))
    .limit(200);
  return rows.map((r) => ({ ...r, staffRole: isStaffRole(r.staffRole) ? r.staffRole : null }));
}

/** SQL guard: the org keeps at least one active owner (full admin) besides `profileId`. */
function anotherActiveOwnerExists(orgId: string, profileId: string) {
  return sql`EXISTS (
    SELECT 1 FROM profiles p LEFT JOIN staff_roles s ON s.profile_id = p.id
    WHERE p.org_id = ${orgId} AND p.role = 'admin' AND p.deactivated_at IS NULL
      AND s.id IS NULL AND p.id <> ${profileId}
  )`;
}

const isDeactivated = (profileId: string) => sql`EXISTS (SELECT 1 FROM profiles WHERE id = ${profileId} AND deactivated_at IS NOT NULL)`;
const isRestricted = (profileId: string) => sql`EXISTS (SELECT 1 FROM staff_roles WHERE profile_id = ${profileId})`;

async function findOrgAdmin(orgId: string, profileId: string) {
  const rows = await db
    .select({ deactivatedAt: profiles.deactivatedAt })
    .from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.orgId, orgId), eq(profiles.role, 'admin')))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Sets a restricted role, or clears it (owner/full admin) when role is null.
 * Restricting is atomic and refused when it would leave the org without an active owner; on success the
 * profile's owner-assistant link and pending invitations are dropped in the same batch (full-admin-only powers).
 */
export async function setStaffRole(orgId: string, profileId: string, role: StaffRole | null, actorProfileId: string): Promise<TeamChangeResult> {
  if (!(await findOrgAdmin(orgId, profileId))) return 'not_found';

  if (role === null) {
    await db.delete(staffRoles).where(and(eq(staffRoles.profileId, profileId), eq(staffRoles.orgId, orgId)));
    return 'ok';
  }

  const now = Date.now();
  const [rows] = await db.batch([
    insertWhere(staffRoles, {
      id: crypto.randomUUID(), orgId, profileId, role, createdBy: actorProfileId, createdAt: now, updatedAt: now,
    }, anotherActiveOwnerExists(orgId, profileId))
      .onConflictDoUpdate({ target: staffRoles.profileId, set: { role, updatedAt: new Date(now) } })
      .returning({ profileId: staffRoles.profileId }),
    unlinkProfileWhen(profileId, isRestricted(profileId)),
    revokeInvitationsInvitedByWhen(profileId, isRestricted(profileId)),
  ]);
  return rows.length > 0 ? 'ok' : 'last_owner';
}

/**
 * Blocks a member without deleting any history: sets deactivated_at, drops their sessions and owner-assistant
 * link, and revokes the invitations and API keys they created.
 * Atomic; refused when it would leave the org without an active owner.
 */
export async function deactivateMember(orgId: string, profileId: string): Promise<TeamChangeResult> {
  const target = await findOrgAdmin(orgId, profileId);
  if (!target) return 'not_found';
  if (target.deactivatedAt) return 'ok';

  const now = new Date();
  const [updated] = await db.batch([
    db.update(profiles)
      .set({ deactivatedAt: now, updatedAt: now })
      .where(and(
        eq(profiles.id, profileId), eq(profiles.orgId, orgId), isNull(profiles.deactivatedAt),
        anotherActiveOwnerExists(orgId, profileId),
      ))
      .returning({ id: profiles.id }),
    db.delete(sessions).where(
      sql`${sessions.userId} IN (SELECT user_id FROM profiles WHERE id = ${profileId} AND deactivated_at IS NOT NULL)`,
    ),
    unlinkProfileWhen(profileId, isDeactivated(profileId)),
    revokeInvitationsInvitedByWhen(profileId, isDeactivated(profileId)),
    revokeApiKeysCreatedByWhen(profileId, isDeactivated(profileId)),
  ]);
  return updated.length > 0 ? 'ok' : 'last_owner';
}

export async function reactivateMember(orgId: string, profileId: string): Promise<TeamChangeResult> {
  const rows = await db
    .update(profiles)
    .set({ deactivatedAt: null, updatedAt: new Date() })
    .where(and(eq(profiles.id, profileId), eq(profiles.orgId, orgId), eq(profiles.role, 'admin'), isNotNull(profiles.deactivatedAt)))
    .returning({ id: profiles.id });
  if (rows.length > 0) return 'ok';
  return (await findOrgAdmin(orgId, profileId)) ? 'ok' : 'not_found';
}
