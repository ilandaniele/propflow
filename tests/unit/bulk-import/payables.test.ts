import { describe, expect, it } from 'vitest';
import { PayableRowSchema, decidePayables } from '@/lib/bulk-import/entities/payables';

const refs = {
  propertyIds: new Map([['casa a', 'prop-1']]),
  categoryIds: new Map([['mantenimiento', 'cat-1']]),
  existingPayables: new Map([['ferreteria lima|f001-1', 'pay-1']]),
};

const base = { supplier_name: 'Ferreteria Lima', amount: '350', issued_on: '2026-03-01', due_on: '2026-03-31' };
const parse = (row: Record<string, string>) => PayableRowSchema.parse(row);

describe('payables import', () => {
  it('rejects a due date before the issue date and non-positive amounts', () => {
    expect(PayableRowSchema.safeParse({ ...base, due_on: '2026-02-01' }).success).toBe(false);
    expect(PayableRowSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
    expect(PayableRowSchema.safeParse({ ...base, issued_on: '01/03/2026' }).success).toBe(false);
  });

  it('updates the payable with the same supplier and document and resolves references', () => {
    const [decision] = decidePayables(
      [parse({ ...base, document_ref: 'F001-1', property_name: 'casa a', category_name: 'Mantenimiento' })],
      refs,
    );
    expect(decision).toMatchObject({
      id: 'pay-1',
      action: 'update',
      values: { amount: '350.00', propertyId: 'prop-1', categoryId: 'cat-1' },
    });
  });

  it('always creates payables without a document reference', () => {
    const [first, second] = decidePayables([parse(base), parse(base)], refs);
    expect(first).toMatchObject({ action: 'create' });
    expect('key' in first && 'key' in second && first.key !== second.key).toBe(true);
  });

  it('flags property and category names not found in the org', () => {
    const [decision] = decidePayables([parse({ ...base, property_name: 'Otra', category_name: 'Nada' })], refs);
    expect(decision).toEqual({
      issues: [{ field: 'property_name', code: 'not_found' }, { field: 'category_name', code: 'not_found' }],
    });
  });
});
