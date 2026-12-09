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

/** Profiles of the tenants holding an active contract on the unit, or on any unit of the property, inside the org. */
export async function activeResidentProfileIds(orgId: string, scope: { unitId: string } | { propertyId: string }): Promise<string[]> {
  const rows = await db
    .select({ profileId: tenants.profileId })
    .from(contracts)
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .innerJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, orgId)))
    .where(and(
      eq(contracts.orgId, orgId),
      eq(contracts.status, 'active'),
      'unitId' in scope ? eq(contracts.unitId, scope.unitId) : eq(units.propertyId, scope.propertyId),
    ));
  return [...new Set(rows.flatMap((row) => (row.profileId ? [row.profileId] : [])))];
}
