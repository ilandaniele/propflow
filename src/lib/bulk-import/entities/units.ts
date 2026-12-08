import { and, eq, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { units } from '@/lib/db/schema';
import { UnitRowSchema } from '@/lib/data-import/schemas';
import { normalizeKey, selectInChunks } from '../lookup';
import type { EntityDefinition, RowDecision } from '../types';
import { findPropertiesByName } from './properties';

export type UnitRow = z.infer<typeof UnitRowSchema>;

export interface UnitRefs {
  propertyIds: Map<string, string>;
  existingUnits: Map<string, { id: string; toiletType: string }>;
}

const unitKey = (propertyId: string, label: string) => `${propertyId}|${normalizeKey(label)}`;

async function loadUnitRefs(rows: UnitRow[], orgId: string): Promise<UnitRefs> {
  const propertyIds = await findPropertiesByName(rows.map((row) => row.property_name), orgId);
  const existing = await selectInChunks([...propertyIds.values()], (part) =>
    db.select({ id: units.id, propertyId: units.propertyId, label: sql<string>`lower(${units.label})`, toiletType: units.toiletType })
      .from(units)
      .where(and(eq(units.orgId, orgId), inArray(units.propertyId, part))));
  return {
    propertyIds,
    existingUnits: new Map(existing.map((unit) => [unitKey(unit.propertyId, unit.label), unit])),
  };
}

export function decideUnits(rows: UnitRow[], refs: UnitRefs): RowDecision[] {
  return rows.map((row) => {
    const propertyId = refs.propertyIds.get(normalizeKey(row.property_name));
    if (!propertyId) return { issues: [{ field: 'property_name', code: 'not_found' }] };
    const key = unitKey(propertyId, row.label);
    const existing = refs.existingUnits.get(key);
    return {
      key,
      id: existing?.id,
      action: existing ? 'update' : 'create',
      values: {
        propertyId,
        label: row.label,
        floor: row.floor,
        bedrooms: row.bedrooms,
        monthlyRentDefault: row.monthly_rent,
        toiletType: row.toilet_type ?? existing?.toiletType,
      },
    };
  });
}

export const unitsImport: EntityDefinition<UnitRow> = {
  columns: Object.keys(UnitRowSchema.shape),
  requiredColumns: ['property_name', 'label'],
  example: { property_name: 'Casa Miraflores', label: '101', floor: '1', bedrooms: '1', monthly_rent: '1200.00', toilet_type: 'private' },
  schema: UnitRowSchema,
  table: units,
  updateColumns: ['floor', 'bedrooms', 'monthlyRentDefault', 'toiletType'],
  async plan(rows, orgId) {
    return decideUnits(rows, await loadUnitRefs(rows, orgId));
  },
};
