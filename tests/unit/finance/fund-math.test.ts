import { describe, expect, it } from 'vitest';
import {
  activeInMonth,
  collectedByFund,
  contributionCents,
  installmentCents,
  percentToBp,
  planFee,
  type OccupancySpan,
} from '@/lib/funds/fund-math';

const span = (unitId: string, overrides: Partial<OccupancySpan> = {}): OccupancySpan => ({
  unitId,
  contractId: `c-${unitId}`,
  tenantId: `t-${unitId}`,
  startDate: '2024-01-01',
  endDate: null,
  actualExitDate: null,
  ...overrides,
});

describe('installmentCents', () => {
  it('splits evenly when the total divides', () => {
    expect(installmentCents(120_000, 12)).toEqual(Array(12).fill(10_000));
  });

  it('gives remainder cents to the first installments and keeps the total', () => {
    const parts = installmentCents(100_000, 3);
    expect(parts).toEqual([33_334, 33_333, 33_333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100_000);
  });

  it('handles totals smaller than the installment count', () => {
    expect(installmentCents(2, 3)).toEqual([1, 1, 0]);
  });
});

describe('percent contribution', () => {
  it('converts percent to basis points', () => {
    expect(percentToBp(10)).toBe(1000);
    expect(percentToBp(2.55)).toBe(255);
  });

  it('applies the percentage to the base in cents, rounding half up', () => {
    expect(contributionCents(30_000, 1000)).toBe(3_000);
    expect(contributionCents(12_345, 1000)).toBe(1_235);
    expect(contributionCents(999, 250)).toBe(25);
    expect(contributionCents(10_000, 10_000)).toBe(10_000);
  });
});

describe('activeInMonth', () => {
  it('covers contracts overlapping the month', () => {
    expect(activeInMonth(span('a', { startDate: '2026-03-31' }), '2026-03')).toBe(true);
    expect(activeInMonth(span('a', { startDate: '2026-04-01' }), '2026-03')).toBe(false);
    expect(activeInMonth(span('a', { endDate: '2026-02-28' }), '2026-03')).toBe(false);
    expect(activeInMonth(span('a', { actualExitDate: '2026-03-01' }), '2026-03')).toBe(true);
  });
});

describe('planFee', () => {
  const units = [
    { unitId: 'a', label: '101', areaM2: 50 },
    { unitId: 'b', label: '102', areaM2: 150 },
  ];

  it('splits by unit then into monthly installments with every cent billed', () => {
    const plan = planFee({ totalCents: 100_000, installments: 3, startMonth: '2026-11', method: 'equal' }, units, [span('a'), span('b')]);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.installments.map((installment) => installment.month)).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(plan.installments[0].charges.map((charge) => charge.cents)).toEqual([16_667, 16_667]);
    expect(plan.installments[1].charges.map((charge) => charge.cents)).toEqual([16_667, 16_667]);
    expect(plan.installments[2].charges.map((charge) => charge.cents)).toEqual([16_666, 16_666]);
    expect(plan.billedCents).toBe(100_000);
    expect(plan.unbilledCents).toBe(0);
  });

  it('prorates by area', () => {
    const plan = planFee({ totalCents: 40_000, installments: 2, startMonth: '2026-01', method: 'area' }, units, [span('a'), span('b')]);
    if (!plan.ok) throw new Error('expected plan');
    expect(plan.installments[0].charges).toMatchObject([
      { unitId: 'a', contractId: 'c-a', tenantId: 't-a', cents: 5_000 },
      { unitId: 'b', contractId: 'c-b', tenantId: 't-b', cents: 15_000 },
    ]);
  });

  it('leaves vacant months unbilled', () => {
    const plan = planFee({ totalCents: 40_000, installments: 2, startMonth: '2026-01', method: 'equal' }, units, [span('a'), span('b', { endDate: '2026-01-31' })]);
    if (!plan.ok) throw new Error('expected plan');
    expect(plan.installments[1].charges.map((charge) => charge.unitId)).toEqual(['a']);
    expect(plan.unbilledCents).toBe(10_000);
  });

  it('reports units without area', () => {
    const plan = planFee({ totalCents: 100, installments: 1, startMonth: '2026-01', method: 'area' }, [{ unitId: 'a', label: '101', areaM2: null }], []);
    expect(plan).toEqual({ ok: false, reason: 'missing_area', unitLabels: ['101'] });
  });

  it('rejects a property without units', () => {
    expect(planFee({ totalCents: 100, installments: 1, startMonth: '2026-01', method: 'equal' }, [], [])).toEqual({ ok: false, reason: 'no_units' });
  });
});

describe('collectedByFund', () => {
  it('settles the oldest charges first and credits the fund share', () => {
    const charges = [
      { tenantId: 't1', cents: 50_000, dueDate: '2026-01-05', fundId: null },
      { tenantId: 't1', cents: 10_000, dueDate: '2026-02-05', fundId: 'f1' },
      { tenantId: 't1', cents: 10_000, dueDate: '2026-03-05', fundId: 'f1' },
      { tenantId: 't2', cents: 5_000, dueDate: '2026-01-05', fundId: 'f2' },
    ];
    const collected = collectedByFund(charges, new Map([['t1', 65_000], ['t2', 9_000]]));
    expect(collected.get('f1')).toBe(15_000);
    expect(collected.get('f2')).toBe(5_000);
  });

  it('credits nothing without payments', () => {
    expect(collectedByFund([{ tenantId: 't1', cents: 100, dueDate: '2026-01-01', fundId: 'f1' }], new Map()).get('f1')).toBe(0);
  });
});
