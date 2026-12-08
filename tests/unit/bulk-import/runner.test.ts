import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { properties } from '@/lib/db/schema';
import { planImport } from '@/lib/bulk-import/runner';
import type { EntityDefinition } from '@/lib/bulk-import/types';

const definition: EntityDefinition<{ name: string }> = {
  columns: ['name'],
  requiredColumns: ['name'],
  example: {},
  schema: z.object({ name: z.string().min(1) }),
  table: properties,
  updateColumns: [],
  async plan(rows) {
    return rows.map((row) => (row.name === 'missing'
      ? { issues: [{ field: 'name', code: 'not_found' as const }] }
      : { key: row.name.toLowerCase(), action: row.name === 'Old' ? 'update' as const : 'create' as const, id: row.name === 'Old' ? 'id-1' : undefined, values: { name: row.name } }));
  },
};

describe('planImport', () => {
  it('combines schema errors, entity issues and in-file duplicates per row', async () => {
    const plan = await planImport(definition, [
      { name: 'New' },
      { name: '' },
      { name: 'missing' },
      { name: 'Old' },
      { name: 'new' },
    ], 'org-1');

    expect(plan.rows.map((row) => [row.rowNumber, row.action])).toEqual([
      [2, 'create'], [3, 'error'], [4, 'error'], [5, 'update'], [6, 'error'],
    ]);
    expect(plan.rows[1].issues).toEqual([{ field: 'name', code: 'invalid' }]);
    expect(plan.rows[4].issues).toEqual([{ field: 'name', code: 'duplicate' }]);
    expect(plan.summary).toEqual({ created: 1, updated: 1, failed: 3 });
    expect(plan.writes).toHaveLength(2);
    expect(plan.writes[1]).toEqual({ id: 'id-1', values: { name: 'Old' } });
  });
});
