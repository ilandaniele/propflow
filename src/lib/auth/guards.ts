import { cache } from 'react';
import { auth } from '@/auth';
import { db } from '@/lib/db';
import { profiles, staffRoles } from '@/lib/db/schema';
import { canAccess, canAccessPayroll, isStaffRole, type StaffAccess, type StaffArea, type StaffRole } from './permissions';
import { and, eq, isNull } from 'drizzle-orm';
import type { Profile } from '@/types';
import { resolveActiveOrg } from '@/lib/memberships/active-org';

export interface AuthContext {
  userId: string;
  orgId: string;
  role: 'admin' | 'tenant';
  /** Restricted staff role for admins; null means full admin (or a tenant). */
  staffRole: StaffRole | null;
  profile: Profile;
}

/**
 * Returns the authenticated NextAuth session user for the current request.
 *
 * Wrapped in React.cache() so the session round-trip happens at most once
 * per React render pass regardless of how many Server Components call it.
 */
export const getCachedUser = cache(async () => {
  const session = await auth();
  if (!session?.user?.id) return null;
  return session.user as { id: string; email?: string | null; name?: string | null };
});

/**
 * Returns the authenticated user's profile row for the current request.
 *
 * Wrapped in React.cache() so the profiles SELECT is issued at most once per
 * render pass. Returns null if the user is not authenticated or has no profile row.
 */
export const getProfile = cache(async (): Promise<Profile | null> => {
  const user = await getCachedUser();
  if (!user) return null;
  return getProfileFast(user.id);
});

/**
 * Verify the caller is authenticated. Returns AuthContext or throws.
 * Use in every Server Action and Route Handler.
 */
export const requireUser = cache(async (): Promise<AuthContext> => {
  const user = await getCachedUser();
  if (!user) throw new Error('UNAUTHORIZED');

  const profile = await getProfile();
  if (!profile) throw new Error('UNAUTHORIZED');

  return {
    userId: user.id,
    orgId:  profile.org_id,
    role:   profile.role,
    staffRole: staffRoleOf(profile),
    profile,
  };
});

export function staffRoleOf(profile: Profile | null): StaffRole | null {
  const value = (profile as unknown as { staff_role?: unknown } | null)?.staff_role;
  return isStaffRole(value) ? value : null;
}

/**
 * Verify the caller is a full admin (no restricted staff role). Returns AuthContext or throws.
 */
export async function requireAdmin(): Promise<AuthContext> {
  const ctx = await requireUser();
  if (ctx.role !== 'admin' || ctx.staffRole !== null) {
    throw new Error('FORBIDDEN');
  }
  return ctx;
}

/**
 * Verify the caller is an admin allowed to read or write one dashboard area.
 * Full admins always pass; restricted staff pass only for their area.
 */
export async function requireStaff(area: StaffArea, access: StaffAccess): Promise<AuthContext> {
  const ctx = await requireUser();
  if (ctx.role !== 'admin' || !canAccess(ctx.staffRole, area, access)) {
    throw new Error('FORBIDDEN');
  }
  return ctx;
}

/** Payroll is finance-only: full admins and the finance role pass, viewers and operations do not. */
export async function requirePayrollStaff(): Promise<AuthContext> {
  const ctx = await requireUser();
  if (ctx.role !== 'admin' || !canAccessPayroll(ctx.staffRole)) {
    throw new Error('FORBIDDEN');
  }
  return ctx;
}

/** For actions open to tenants too: tenants pass, admins need area write access. */
export function canStaffWrite(ctx: AuthContext, area: StaffArea): boolean {
  return ctx.role !== 'admin' || canAccess(ctx.staffRole, area, 'write');
}

/** For reads open to tenants too: tenants pass, admins need area read access. */
export function canStaffRead(ctx: AuthContext, area: StaffArea): boolean {
  return ctx.role !== 'admin' || canAccess(ctx.staffRole, area, 'read');
}

/** For actions open to tenants too: tenants pass, admins must be owners/full admins (no restricted role). */
export function isTenantOrFullAdmin(ctx: AuthContext): boolean {
  return ctx.role !== 'admin' || ctx.staffRole === null;
}

/**
 * Verify the caller is a tenant. Returns AuthContext or throws.
 */
export async function requireTenant(): Promise<AuthContext> {
  const ctx = await requireUser();
  if (ctx.role !== 'tenant') {
    throw new Error('FORBIDDEN');
  }
  return ctx;
}

/**
 * Fast-path profile lookup for layouts — queries Drizzle directly.
 * Returns null when no row is found.
 */
export async function getProfileFast(userId: string): Promise<Profile | null> {
  const rows = await db
    .select({
      id:       profiles.id,
      orgId:    profiles.orgId,
      role:     profiles.role,
      fullName: profiles.fullName,
      phone:    profiles.phone,
      email:    profiles.email,
      staffRole: staffRoles.role,
    })
    .from(profiles)
    .leftJoin(staffRoles, eq(staffRoles.profileId, profiles.id))
    .where(and(eq(profiles.userId, userId), isNull(profiles.deactivatedAt)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return resolveActiveOrg(userId, {
    id:        row.id,
    org_id:    row.orgId,
    role:      row.role as 'admin' | 'tenant',
    full_name: row.fullName ?? undefined,
    phone:     row.phone ?? undefined,
    email:     row.email ?? undefined,
    staff_role: isStaffRole(row.staffRole) ? row.staffRole : null,
  } as unknown as Profile);
}

/**
 * Fast-path org name lookup for layouts — queries Drizzle directly.
 * Returns null when no row is found.
 */
export async function getOrgNameFast(orgId: string): Promise<string | null> {
  const { organizations } = await import('@/lib/db/schema');
  const rows = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, orgId))
    .limit(1);
  return rows[0]?.name ?? null;
}
