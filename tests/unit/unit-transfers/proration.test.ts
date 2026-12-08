import { describe, expect, it } from 'vitest';
import { deliverySplit, planChargeTransfer, previousDay, splitCents } from '@/lib/unit-transfers/proration';
import { groupByDeveloper } from '@/lib/unit-transfers/report';
import { TransferUnitSchema } from '@/lib/unit-transfers/schemas';

const UNIT = '11111111-1111-4111-8111-111111111111';
const TENANT = '22222222-2222-4222-8222-222222222222';

describe('deliverySplit', () => {
  it('gives the whole month to the new party on the 1st', () => {
    expect(deliverySplit('2026-03-01')).toEqual({ fromDays: 0, toDays: 31 });
  });

  it('gives only the last day to the new party on the last day', () => {
    expect(deliverySplit('2026-04-30')).toEqual({ fromDays: 29, toDays: 1 });
  });

  it('uses 28 days in February and 29 in leap years', () => {
    expect(deliverySplit('2026-02-15')).toEqual({ fromDays: 14, toDays: 14 });
    expect(deliverySplit('2028-02-15')).toEqual({ fromDays: 14, toDays: 15 });
  });
});

describe('splitCents', () => {
  it('keeps the sum exact when the split does not divide evenly', () => {
    const [from, to] = splitCents(100_00, deliverySplit('2026-01-11'));
    expect(from + to).toBe(100_00);
    expect([from, to]).toEqual([32_26, 67_74]);
  });

  it('hands the leftover cent to the previous party', () => {
    expect(splitCents(1, deliverySplit('2026-03-16'))).toEqual([1, 0]);
    expect(splitCents(1001, { fromDays: 1, toDays: 1 })).toEqual([501, 500]);
  });
});

describe('previousDay', () => {
  it('crosses month and leap-year boundaries', () => {
    expect(previousDay('2026-03-01')).toBe('2026-02-28');
    expect(previousDay('2028-03-01')).toBe('2028-02-29');
    expect(previousDay('2026-01-01')).toBe('2025-12-31');
  });
});

describe('planChargeTransfer', () => {
  const charges = [
    { id: 'feb', period: '2026-02-01', amount: '850.00' },
    { id: 'mar', period: '2026-03-01', amount: '850.00' },
    { id: 'apr', period: '2026-04-01', amount: '850.00' },
    { id: 'none', period: null, amount: '10.00' },
  ];

  it('splits the delivery month, moves later months, keeps earlier ones', () => {
    const plan = planChargeTransfer(charges, '2026-03-11');
    expect(plan.move).toEqual(['apr']);
    expect(plan.split).toEqual([{ id: 'mar', fromAmount: '274.20', toAmount: '575.80' }]);
  });

  it('moves the whole delivery month on the 1st', () => {
    const plan = planChargeTransfer(charges, '2026-03-01');
    expect(plan).toEqual({ split: [], move: ['mar', 'apr'] });
  });

  it('splits one day off on the last day of February', () => {
    const plan = planChargeTransfer([{ id: 'feb', period: '2026-02-01', amount: '280.00' }], '2026-02-28');
    expect(plan.split).toEqual([{ id: 'feb', fromAmount: '270.00', toAmount: '10.00' }]);
  });

  it('leaves a charge too small to split with the previous party', () => {
    const plan = planChargeTransfer([{ id: 'tiny', period: '2026-03-01', amount: '0.01' }], '2026-03-31');
    expect(plan).toEqual({ split: [], move: [] });
  });
});

describe('TransferUnitSchema', () => {
  it('requires exactly one of an existing party or a new name', () => {
    const base = { unit_id: UNIT, delivery_date: '2026-03-11' };
    expect(TransferUnitSchema.safeParse({ ...base, tenant_id: TENANT }).success).toBe(true);
    expect(TransferUnitSchema.safeParse({ ...base, tenant_id: '', full_name: 'Ana' }).success).toBe(true);
    expect(TransferUnitSchema.safeParse({ ...base, tenant_id: '', full_name: '' }).success).toBe(false);
    expect(TransferUnitSchema.safeParse({ ...base, tenant_id: TENANT, full_name: 'Ana' }).success).toBe(false);
  });

  it('rejects impossible dates', () => {
    expect(TransferUnitSchema.safeParse({ unit_id: UNIT, delivery_date: '2026-02-30', tenant_id: TENANT }).success).toBe(false);
  });
});

describe('groupByDeveloper', () => {
  it('groups rows under each flagged developer', () => {
    const groups = groupByDeveloper(
      [{ id: 'd1', fullName: 'Dev One' }, { id: 'd2', fullName: 'Dev Two' }],
      [{ developerId: 'd1', unitId: 'u1' }],
      [{ developerId: 'd2', id: 't1' }, { developerId: 'gone', id: 't2' }],
    );
    expect(groups).toEqual([
      { id: 'd1', name: 'Dev One', pending: [{ developerId: 'd1', unitId: 'u1' }], delivered: [] },
      { id: 'd2', name: 'Dev Two', pending: [], delivered: [{ developerId: 'd2', id: 't1' }] },
    ]);
  });
});
