import { and, eq, inArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { properties } from '@/lib/db/schema';
import { PropertyRowSchema } from '@/lib/data-import/schemas';
import { normalizeKey, selectInChunks } from '../lookup';
import type { EntityDefinition, RowDecision } from '../types';

export type PropertyRow = z.infer<typeof PropertyRowSchema>;

/** Lower-cased name → id, scoped to one org. */
export async function findPropertiesByName(names: string[], orgId: string): Promise<Map<string, string>> {
  const nameKey = sql<string>`lower(${properties.name})`;
  const found = await selectInChunks(names.map(normalizeKey), (part) =>
    db.select({ id: properties.id, name: nameKey }).from(properties)
      .where(and(eq(properties.orgId, orgId), inArray(nameKey, part))));
  return new Map(found.map((row) => [row.name, row.id]));
}

export function decideProperties(rows: PropertyRow[], existing: Map<string, string>): RowDecision[] {
  return rows.map((row) => {
    const key = normalizeKey(row.name);
    const id = existing.get(key);
    return {
      key,
      id,
      action: id ? 'update' : 'create',
      values: { name: row.name, address: row.address, city: row.city, district: row.district, country: row.country },
    };
  });
}

export const propertiesImport: EntityDefinition<PropertyRow> = {
  columns: Object.keys(PropertyRowSchema.shape),
  requiredColumns: ['name'],
  example: { name: 'Casa Miraflores', address: 'Av. Larco 123', city: 'Lima', district: 'Miraflores', country: 'Peru' },
  schema: PropertyRowSchema,
  table: properties,
  updateColumns: ['address', 'city', 'district', 'country'],
  async plan(rows, orgId) {
    return decideProperties(rows, await findPropertiesByName(rows.map((row) => row.name), orgId));
  },
};
