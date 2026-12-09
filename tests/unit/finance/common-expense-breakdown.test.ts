import { describe, it, expect } from 'vitest';
import { sumCents, toExpenseBreakdown } from '@/lib/finance/common-expense-breakdown';
import { centsToAmount, splitCommonCharge } from '@/lib/finance/common-charge-split';

const row = (categoryName: string | null, baseCents: number, foreignCount = 0) => ({
  categoryId: categoryName ? `c-${categoryName}` : null,
  categoryName,
  baseCents,
  foreignCount,
});

describe('toExpenseBreakdown', () => {
  it('orders categories by amount, then by name, and keeps uncategorized with a null name', () => {
    const breakdown = toExpenseBreakdown([row('Agua', 12000), row(null, 5000), row('Luz', 30000), row('Ascensor', 12000)]);
    expect(breakdown.categories).toEqual([
      { categoryId: 'c-Luz', name: 'Luz', cents: 30000 },
      { categoryId: 'c-Agua', name: 'Agua', cents: 12000 },
      { categoryId: 'c-Ascensor', name: 'Ascensor', cents: 12000 },
      { categoryId: null, name: null, cents: 5000 },
    ]);
  });

  it('drops categories with no base-currency amount but still counts their foreign expenses', () => {
    const breakdown = toExpenseBreakdown([row('Seguro', 0, 2), row('Limpieza', 8000, 1)]);
    expect(breakdown.categories.map((category) => category.name)).toEqual(['Limpieza']);
    expect(breakdown.foreignCount).toBe(3);
  });

  it('returns nothing for an empty month', () => {
    expect(toExpenseBreakdown([])).toEqual({ categories: [], foreignCount: 0 });
  });
});

describe('month expenses prorated per unit', () => {
  const units = [
    { unitId: 'u1', label: 'Dpto 1', areaM2: 50 },
    { unitId: 'u2', label: 'Dpto 2', areaM2: 70.5 },
    { unitId: 'u3', label: 'Dpto 3', areaM2: 80 },
  ];
  const categories = toExpenseBreakdown([row('Luz', 33333), row('Mantenimiento', 66667), row('Agua', 1)]).categories;

  it.each(['equal', 'area'] as const)('splits the selected total to the cent with method %s', (method) => {
    const total = sumCents(categories);
    expect(centsToAmount(total)).toBe('1000.01');
    const result = splitCommonCharge(Number(centsToAmount(total)), method, units);
    if (!result.ok) throw new Error(result.reason);
    expect(result.shares.reduce((sum, share) => sum + share.cents, 0)).toBe(total);
  });

  it('gives each unit its coefficient share, leftover cents to the first units', () => {
    const result = splitCommonCharge(Number(centsToAmount(sumCents(categories))), 'area', units);
    if (!result.ok) throw new Error(result.reason);
    expect(result.shares.map((share) => share.cents)).toEqual([24938, 35163, 39900]);
  });
});
