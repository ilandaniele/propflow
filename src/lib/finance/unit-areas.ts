import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { asBatch, chunk } from '@/lib/db/batch';
import { units } from '@/lib/db/schema';
import { MAX_UNITS_PER_PROPERTY } from '@/lib/schemas/common-charge-inputs';
import { labelCollator } from './common-charge-split';

export interface UnitArea {
  unitId: string;
  label: string;
  areaM2: string | null;
}

export interface UnitAreaUpdate {
  unitId: string;
  areaM2: number | null;
}

/** Ids per ownership lookup: with the org and property binds they stay under D1's 100 bound-parameter cap. */
const OWNERSHIP_IDS_PER_QUERY = 90;

const propertyUnits = (orgId: string, propertyId: string) => and(eq(units.orgId, orgId), eq(units.propertyId, propertyId));

export async function listUnitAreas(orgId: string, propertyId: string): Promise<UnitArea[]> {
  const rows = await db
    .select({ unitId: units.id, label: units.label, areaM2: units.areaM2 })
    .from(units)
    .where(propertyUnits(orgId, propertyId))
    .orderBy(asc(units.label))
    .limit(MAX_UNITS_PER_PROPERTY);
  return rows.sort((a, b) => labelCollator.compare(a.label, b.label));
}

/** Writes every unit's m² in one atomic batch; refuses the whole update if any unit is outside the org's property. */
export async function saveUnitAreas(orgId: string, propertyId: string, updates: readonly UnitAreaUpdate[]): Promise<'not_found' | 'saved'> {
  const unitIds = updates.map((update) => update.unitId);
  const ownedPerChunk = await Promise.all(chunk(unitIds, OWNERSHIP_IDS_PER_QUERY).map((ids) => db
    .select({ id: units.id })
    .from(units)
    .where(and(propertyUnits(orgId, propertyId), inArray(units.id, ids)))));
  const ownedCount = ownedPerChunk.reduce((sum, owned) => sum + owned.length, 0);
  if (ownedCount !== unitIds.length) return 'not_found';

  const updatedAt = new Date();
  const statements = updates.map((update) => db
    .update(units)
    .set({ areaM2: update.areaM2 === null ? null : String(update.areaM2), updatedAt })
    .where(and(propertyUnits(orgId, propertyId), eq(units.id, update.unitId))));
  const batch = asBatch(statements);
  if (batch) await db.batch(batch);
  return 'saved';
}
