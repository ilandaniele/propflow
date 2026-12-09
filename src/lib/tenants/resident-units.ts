import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { contracts, tenants, units } from '@/lib/db/schema';

/** True when the resident holds an active contract on the unit, all inside their org. */
export async function residentOwnsUnit(orgId: string, profileId: string, unitId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId), eq(contracts.unitId, unitId)))
    .limit(1);
  return Boolean(row);
}
