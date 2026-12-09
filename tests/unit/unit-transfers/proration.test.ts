import { describe, expect, it } from 'vitest';
import { bumpDueDate, chargeMonth, deliverySplit, planChargeTransfer, previousDay, splitCents } from '@/lib/unit-transfers/proration';
import { groupByDeveloper } from '@/lib/unit-transfers/report';
import { TransferUnitSchema } from '@/lib/unit-transfers/schemas';
import { chargesCoveredByPayments, limaToday } from '@/lib/unit-transfers/settlement';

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

  it('counts the developer days from the contract start when it began in the delivery month', () => {
    expect(deliverySplit('2026-03-11', '2026-03-05')).toEqual({ fromDays: 6, toDays: 21 });
    expect(deliverySplit('2026-03-11', '2026-03-10')).toEqual({ fromDays: 1, toDays: 21 });
  });

  it('ignores a contract start from an earlier month', () => {
    expect(deliverySplit('2026-03-11', '2026-02-20')).toEqual({ fromDays: 10, toDays: 21 });
    expect(deliverySplit('2026-03-11', '2025-03-05')).toEqual({ fromDays: 10, toDays: 21 });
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

describe('planChargeTransfer with a mid-month start and charges without period', () => {
  it('splits the delivery month by the days the developer held the unit', () => {
    const plan = planChargeTransfer([{ id: 'mar', period: '2026-03-01', amount: '850.00' }], '2026-03-11', '2026-03-05');
    expect(plan.split).toEqual([{ id: 'mar', fromAmount: '188.89', toAmount: '661.11' }]);
  });

  it('places a charge without period by its due date', () => {
    const plan = planChargeTransfer([
      { id: 'later', period: null, dueDate: '2026-04-20', amount: '10.00' },
      { id: 'earlier', period: null, dueDate: '2026-02-20', amount: '10.00' },
      { id: 'nothing', period: null, dueDate: null, amount: '10.00' },
    ], '2026-03-11');
    expect(plan).toEqual({ split: [], move: ['later'] });
    expect(chargeMonth({ period: null, dueDate: '2026-04-20' })).toBe('2026-04');
    expect(chargeMonth({ period: '2026-03-01', dueDate: '2026-04-20' })).toBe('2026-03');
  });
});

describe('bumpDueDate', () => {
  it('never leaves a transferred charge due before the delivery', () => {
    expect(bumpDueDate('2026-03-05', '2026-03-11')).toBe('2026-03-11');
    expect(bumpDueDate('2026-03-11', '2026-03-11')).toBe('2026-03-11');
    expect(bumpDueDate('2026-04-05', '2026-03-11')).toBe('2026-04-05');
    expect(bumpDueDate(null, '2026-03-11')).toBeNull();
  });
});

describe('limaToday', () => {
  it('reads the calendar day in Lima, five hours behind UTC', () => {
    expect(limaToday(new Date('2026-03-11T03:00:00Z'))).toBe('2026-03-10');
    expect(limaToday(new Date('2026-03-11T05:00:00Z'))).toBe('2026-03-11');
  });
});

describe('chargesCoveredByPayments', () => {
  const contractCharges = [
    { id: 'feb', amount: '850.00', dueDate: '2026-02-05' },
    { id: 'mar', amount: '850.00', dueDate: '2026-03-05' },
    { id: 'apr', amount: '850.00', dueDate: '2026-04-05' },
    { id: 'open', amount: '50.00', dueDate: null },
  ];
  const affected = new Set(['mar', 'apr', 'open']);

  it('is empty while the payments only reach older charges', () => {
    expect(chargesCoveredByPayments(contractCharges, affected, 850)).toEqual([]);
    expect(chargesCoveredByPayments(contractCharges, affected, 0)).toEqual([]);
  });

  it('reports a charge covered in part or in full, oldest first', () => {
    expect(chargesCoveredByPayments(contractCharges, affected, 851)).toEqual(['mar']);
    expect(chargesCoveredByPayments(contractCharges, affected, 1700)).toEqual(['mar']);
    expect(chargesCoveredByPayments(contractCharges, affected, 2000)).toEqual(['mar', 'apr']);
  });

  it('settles a charge without due date last', () => {
    expect(chargesCoveredByPayments(contractCharges, affected, 2550)).toEqual(['mar', 'apr']);
    expect(chargesCoveredByPayments(contractCharges, affected, 2560)).toEqual(['mar', 'apr', 'open']);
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

  it('accepts an optional contract and rejects one that is not a uuid', () => {
    const base = { unit_id: UNIT, delivery_date: '2026-03-11', tenant_id: TENANT };
    expect(TransferUnitSchema.safeParse({ ...base, contract_id: UNIT }).success).toBe(true);
    expect(TransferUnitSchema.safeParse({ ...base, contract_id: '' }).success).toBe(true);
    expect(TransferUnitSchema.safeParse({ ...base, contract_id: 'abc' }).success).toBe(false);
  });

  it('allows a new party name as long as a tenant name', () => {
    const base = { unit_id: UNIT, delivery_date: '2026-03-11', tenant_id: '' };
    expect(TransferUnitSchema.safeParse({ ...base, full_name: 'x'.repeat(200) }).success).toBe(true);
    expect(TransferUnitSchema.safeParse({ ...base, full_name: 'x'.repeat(201) }).success).toBe(false);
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
