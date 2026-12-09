import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { communityRoles, contracts, properties, tenants, units } from '@/lib/db/schema';

export interface CommitteeProperty {
  id: string;
  name: string;
}

/** Properties whose committee the signed-in resident sits on: the role's tenant record also needs an active contract on a unit of that property. */
export async function committeePropertiesFor(orgId: string, profileId: string): Promise<CommitteeProperty[]> {
  return db
    .selectDistinct({ id: properties.id, name: properties.name })
    .from(communityRoles)
    .innerJoin(tenants, and(eq(tenants.id, communityRoles.tenantId), eq(tenants.orgId, orgId)))
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId), eq(units.propertyId, communityRoles.propertyId)))
    .innerJoin(properties, and(eq(properties.id, communityRoles.propertyId), eq(properties.orgId, orgId)))
    .where(and(eq(communityRoles.orgId, orgId), eq(communityRoles.role, 'committee'), eq(tenants.profileId, profileId)))
    .orderBy(asc(properties.name));
}

export interface PortalProfiles {
  /** First tenant record of the profile in the org (oldest first), null without any. */
  tenantId: string | null;
  /** Every tenant record of the profile in the org. */
  tenantIds: string[];
  isDeveloper: boolean;
  isCommittee: boolean;
}

/** Which extra portal profiles the resident holds, across every tenant record they have in the org. */
export async function portalProfilesFor(orgId: string, profileId: string): Promise<PortalProfiles> {
  const rows = await db
    .select({
      tenantId: tenants.id,
      isDeveloper: tenants.isDeveloper,
      // Same residency rule as committeePropertiesFor; table names spelled out because the outer column refs render unqualified.
      isCommittee: sql<number>`EXISTS (
        SELECT 1 FROM community_roles cr
        JOIN contracts c ON c.tenant_id = cr.tenant_id AND c.org_id = ${orgId} AND c.status = 'active'
        JOIN units u ON u.id = c.unit_id AND u.org_id = ${orgId} AND u.property_id = cr.property_id
        WHERE cr.tenant_id = tenants.id AND cr.org_id = ${orgId} AND cr.role = 'committee')`,
    })
    .from(tenants)
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId)))
    .orderBy(asc(tenants.createdAt), asc(tenants.id));
  return {
    tenantId: rows[0]?.tenantId ?? null,
    tenantIds: rows.map((row) => row.tenantId),
    isDeveloper: rows.some((row) => Boolean(row.isDeveloper)),
    isCommittee: rows.some((row) => Boolean(row.isCommittee)),
  };
}

export async function listTenantCommitteeRoles(orgId: string, tenantId: string): Promise<CommitteeProperty[]> {
  return db
    .select({ id: properties.id, name: properties.name })
    .from(communityRoles)
    .innerJoin(properties, and(eq(properties.id, communityRoles.propertyId), eq(properties.orgId, orgId)))
    .where(and(eq(communityRoles.orgId, orgId), eq(communityRoles.tenantId, tenantId), eq(communityRoles.role, 'committee')))
    .orderBy(asc(properties.name));
}

export type GrantOutcome = 'not_found' | 'not_resident' | { tenantName: string; created: boolean };

/** Grants the committee role when the tenant and the property belong to the org and the tenant holds an active contract in that property. */
export async function grantCommitteeRole(input: { orgId: string; tenantId: string; propertyId: string; createdBy: string }): Promise<GrantOutcome> {
  const [[tenant], [property]] = await Promise.all([
    db.select({ fullName: tenants.fullName }).from(tenants).where(and(eq(tenants.id, input.tenantId), eq(tenants.orgId, input.orgId))).limit(1),
    db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, input.propertyId), eq(properties.orgId, input.orgId))).limit(1),
  ]);
  if (!tenant || !property) return 'not_found';
  const [residency] = await db
    .select({ id: contracts.id })
    .from(contracts)
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, input.orgId), eq(units.propertyId, input.propertyId)))
    .where(and(eq(contracts.orgId, input.orgId), eq(contracts.tenantId, input.tenantId), eq(contracts.status, 'active')))
    .limit(1);
  if (!residency) return 'not_resident';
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
