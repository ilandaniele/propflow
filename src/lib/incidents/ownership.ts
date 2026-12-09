import { and, eq, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { incidents, tenants } from '@/lib/db/schema';

async function tenantOwnsIncidentWhere(orgId: string, profileId: string, match: SQL): Promise<boolean> {
  const rows = await db
    .select({ id: incidents.id })
    .from(incidents)
    .innerJoin(tenants, and(eq(tenants.id, incidents.tenantId), eq(tenants.orgId, orgId)))
    .where(and(match, eq(incidents.orgId, orgId), eq(tenants.profileId, profileId)))
    .limit(1);
  return rows.length > 0;
}

/** True when the incident belongs to the portal user's own tenant record in the org. */
export function tenantOwnsIncident(orgId: string, profileId: string, incidentId: string): Promise<boolean> {
  return tenantOwnsIncidentWhere(orgId, profileId, eq(incidents.id, incidentId));
}

/** True when the stored photo path belongs to one of the portal user's own incidents. */
export function tenantOwnsIncidentPhoto(orgId: string, profileId: string, photoPath: string): Promise<boolean> {
  return tenantOwnsIncidentWhere(orgId, profileId, eq(incidents.photoPath, photoPath));
}
