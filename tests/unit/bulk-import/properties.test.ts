import { describe, expect, it } from 'vitest';
import { decideProperties, propertiesImport } from '@/lib/bulk-import/entities/properties';

describe('properties import', () => {
  it('requires a name and treats blank cells as missing', () => {
    expect(propertiesImport.schema.safeParse({ name: '' }).success).toBe(false);
    expect(propertiesImport.schema.parse({ name: 'Casa A', city: ' ' })).toEqual({ name: 'Casa A', city: undefined });
  });

  it('updates a property whose name matches case-insensitively and creates the rest', () => {
    const decisions = decideProperties(
      [{ name: 'CASA A', city: 'Lima' }, { name: 'Casa B' }],
      new Map([['casa a', 'prop-1']]),
    );
    expect(decisions[0]).toMatchObject({ key: 'casa a', id: 'prop-1', action: 'update', values: { name: 'CASA A', city: 'Lima' } });
    expect(decisions[1]).toMatchObject({ key: 'casa b', id: undefined, action: 'create' });
  });
});
