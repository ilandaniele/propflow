import { describe, expect, it } from 'vitest';
import { decideUnits, unitsImport } from '@/lib/bulk-import/entities/units';

const refs = {
  propertyIds: new Map([['casa a', 'prop-1']]),
  existingUnits: new Map([['prop-1|101', { id: 'unit-1', toiletType: 'shared' }]]),
};

describe('units import', () => {
  it('validates rent and toilet type', () => {
    expect(unitsImport.schema.safeParse({ property_name: 'Casa A', label: '101', monthly_rent: '12,5' }).success).toBe(false);
    expect(unitsImport.schema.safeParse({ property_name: 'Casa A', label: '101', toilet_type: 'big' }).success).toBe(false);
    expect(unitsImport.schema.safeParse({ property_name: 'Casa A', label: '101', bedrooms: '2' }).success).toBe(true);
  });

  it('flags a property that is not in the org', () => {
    expect(decideUnits([{ property_name: 'Otra', label: '1' }], refs)).toEqual([
      { issues: [{ field: 'property_name', code: 'not_found' }] },
    ]);
  });

  it('updates an existing unit and keeps its toilet type when the cell is blank', () => {
    const [decision] = decideUnits([{ property_name: 'casa a', label: '101', monthly_rent: '900' }], refs);
    expect(decision).toMatchObject({
      id: 'unit-1',
      action: 'update',
      values: { propertyId: 'prop-1', monthlyRentDefault: '900', toiletType: 'shared' },
    });
  });

  it('creates a new unit in a known property', () => {
    const [decision] = decideUnits([{ property_name: 'Casa A', label: '102' }], refs);
    expect(decision).toMatchObject({ key: 'prop-1|102', action: 'create' });
  });
});
