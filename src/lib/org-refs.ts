import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { properties, tenants, units } from '@/lib/db/schema';

export interface OrgRefs {
  tenantId?: string | null;
  unitId?: string | null;
  propertyId?: string | null;
}

/** True when every id supplied belongs to the org; absent ids are not checked. For client-supplied references on admin writes. */
export async function orgOwnsRefs(orgId: string, refs: OrgRefs): Promise<boolean> {
  const checks: Promise<unknown[]>[] = [];
  if (refs.tenantId) checks.push(db.select({ id: tenants.id }).from(tenants).where(and(eq(tenants.id, refs.tenantId), eq(tenants.orgId, orgId))).limit(1));
  if (refs.unitId) checks.push(db.select({ id: units.id }).from(units).where(and(eq(units.id, refs.unitId), eq(units.orgId, orgId))).limit(1));
  if (refs.propertyId) checks.push(db.select({ id: properties.id }).from(properties).where(and(eq(properties.id, refs.propertyId), eq(properties.orgId, orgId))).limit(1));
  const found = await Promise.all(checks);
  return found.every((rows) => rows.length > 0);
}
