import { and, asc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { chargeConcepts, contracts, properties, tenants, units } from '@/lib/db/schema';

const MAX_CONCEPTS = 200;

export async function loadAdditionalChargeFormOptions(orgId: string) {
  const [contractRows, concepts] = await Promise.all([
    db
      .select({
        id: contracts.id,
        propertyName: properties.name,
        unitLabel: units.label,
        tenantName: tenants.fullName,
      })
      .from(contracts)
      .leftJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
      .leftJoin(properties, and(eq(properties.id, units.propertyId), eq(properties.orgId, orgId)))
      .leftJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, orgId)))
      .where(and(eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
      .orderBy(asc(properties.name), asc(units.label)),
    db
      .select({ id: chargeConcepts.id, description: chargeConcepts.description })
      .from(chargeConcepts)
      .where(eq(chargeConcepts.orgId, orgId))
      .orderBy(asc(chargeConcepts.description))
      .limit(MAX_CONCEPTS),
  ]);
  return { contracts: contractRows, concepts };
}
