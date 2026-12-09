import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { communityRoles, properties, tenants } from '@/lib/db/schema';

export interface CommitteeProperty {
  id: string;
  name: string;
}

/** Properties whose committee the signed-in resident sits on, read through their own tenant row in this org. */
export async function committeePropertiesFor(orgId: string, profileId: string): Promise<CommitteeProperty[]> {
  return db
    .selectDistinct({ id: properties.id, name: properties.name })
    .from(communityRoles)
    .innerJoin(tenants, and(eq(tenants.id, communityRoles.tenantId), eq(tenants.orgId, orgId)))
    .innerJoin(properties, and(eq(properties.id, communityRoles.propertyId), eq(properties.orgId, orgId)))
    .where(and(eq(communityRoles.orgId, orgId), eq(communityRoles.role, 'committee'), eq(tenants.profileId, profileId)))
    .orderBy(asc(properties.name));
}

export interface PortalProfiles {
  tenantId: string | null;
  isDeveloper: boolean;
  isCommittee: boolean;
}

/** Which extra portal profiles the resident holds, in one query. */
export async function portalProfilesFor(orgId: string, profileId: string): Promise<PortalProfiles> {
  const [row] = await db
    .select({
      tenantId: tenants.id,
      isDeveloper: tenants.isDeveloper,
      isCommittee: sql<number>`EXISTS (SELECT 1 FROM ${communityRoles} WHERE ${communityRoles.tenantId} = ${tenants.id} AND ${communityRoles.orgId} = ${orgId} AND ${communityRoles.role} = 'committee')`,
    })
    .from(tenants)
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId)))
    .orderBy(sql`${tenants.isDeveloper} DESC`)
    .limit(1);
  if (!row) return { tenantId: null, isDeveloper: false, isCommittee: false };
  return { tenantId: row.tenantId, isDeveloper: Boolean(row.isDeveloper), isCommittee: Boolean(row.isCommittee) };
}

export async function listTenantCommitteeRoles(orgId: string, tenantId: string): Promise<CommitteeProperty[]> {
  return db
    .select({ id: properties.id, name: properties.name })
    .from(communityRoles)
    .innerJoin(properties, and(eq(properties.id, communityRoles.propertyId), eq(properties.orgId, orgId)))
    .where(and(eq(communityRoles.orgId, orgId), eq(communityRoles.tenantId, tenantId), eq(communityRoles.role, 'committee')))
    .orderBy(asc(properties.name));
}

/** Grants the committee role when the tenant and the property both belong to the org; null when either is missing. */
export async function grantCommitteeRole(input: { orgId: string; tenantId: string; propertyId: string; createdBy: string }): Promise<{ tenantName: string; created: boolean } | null> {
  const [[tenant], [property]] = await Promise.all([
    db.select({ fullName: tenants.fullName }).from(tenants).where(and(eq(tenants.id, input.tenantId), eq(tenants.orgId, input.orgId))).limit(1),
    db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, input.propertyId), eq(properties.orgId, input.orgId))).limit(1),
  ]);
  if (!tenant || !property) return null;
  const inserted = await db
    .insert(communityRoles)
    .values({ orgId: input.orgId, tenantId: input.tenantId, propertyId: input.propertyId, role: 'committee', createdBy: input.createdBy })
    .onConflictDoNothing()
    .returning({ id: communityRoles.id });
  return { tenantName: tenant.fullName, created: inserted.length > 0 };
}

export async function revokeCommitteeRole(orgId: string, tenantId: string, propertyId: string): Promise<boolean> {
  const removed = await db
    .delete(communityRoles)
    .where(and(
      eq(communityRoles.orgId, orgId),
      eq(communityRoles.tenantId, tenantId),
      eq(communityRoles.propertyId, propertyId),
      eq(communityRoles.role, 'committee'),
    ))
    .returning({ id: communityRoles.id });
  return removed.length > 0;
}
