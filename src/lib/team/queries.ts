import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { profiles, sessions, staffRoles } from '@/lib/db/schema';
import { isStaffRole, type StaffRole } from '@/lib/auth/permissions';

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
 * Restricting is atomic and refused when it would leave the org without an active owner.
 */
export async function setStaffRole(orgId: string, profileId: string, role: StaffRole | null, actorProfileId: string): Promise<TeamChangeResult> {
  if (!(await findOrgAdmin(orgId, profileId))) return 'not_found';

  if (role === null) {
    await db.delete(staffRoles).where(and(eq(staffRoles.profileId, profileId), eq(staffRoles.orgId, orgId)));
    return 'ok';
  }

  const now = Date.now();
  const rows = await db.all<{ profile_id: string }>(sql`
    INSERT INTO staff_roles (id, org_id, profile_id, role, created_by, created_at, updated_at)
    SELECT ${crypto.randomUUID()}, ${orgId}, ${profileId}, ${role}, ${actorProfileId}, ${now}, ${now}
    WHERE ${anotherActiveOwnerExists(orgId, profileId)}
    ON CONFLICT (profile_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at
    RETURNING profile_id
  `);
  return rows.length > 0 ? 'ok' : 'last_owner';
}

/**
 * Blocks a member without deleting any history: sets deactivated_at and drops their sessions.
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
