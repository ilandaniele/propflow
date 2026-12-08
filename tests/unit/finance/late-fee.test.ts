import { describe, it, expect } from 'vitest';
import { lateFeePeriod, planLateFees, type LateFeePolicy, type LedgerCharge, type AppliedLateFee } from '@/lib/finance/late-fee';

const RATE: LateFeePolicy = { mode: 'rate', monthlyRatePercent: 2, fixedAmount: null, graceDays: 5, capPercent: null };
const FIXED: LateFeePolicy = { mode: 'fixed', monthlyRatePercent: null, fixedAmount: 50, graceDays: 5, capPercent: null };

const rent = (overrides: Partial<LedgerCharge> = {}): LedgerCharge => ({
  id: 'c1', contractId: 'k1', description: 'Renta 2026-10', amount: 1000, dueDate: '2026-10-01', kind: 'rent',
  lateFeeSourceChargeId: null, lateFeeSeq: null, ...overrides,
});

const lateFee = (seq: number, amount: number, dueDate: string, sourceChargeId = 'c1'): LedgerCharge => ({
  id: `fee-${sourceChargeId}-${seq}`, contractId: 'k1', description: 'Interés', amount, dueDate, kind: 'late_fee',
  lateFeeSourceChargeId: sourceChargeId, lateFeeSeq: seq,
});

const plan = (policy: LateFeePolicy, charges: LedgerCharge[], today: string, paid = 0, waived: AppliedLateFee[] = []) =>
  planLateFees({ policy, charges, paid, waived, today });

describe('lateFeePeriod', () => {
  it('is 0 through the last grace day', () => {
    expect(lateFeePeriod('2026-10-01', '2026-10-01', 5)).toBe(0);
    expect(lateFeePeriod('2026-10-01', '2026-10-06', 5)).toBe(0);
  });

  it('starts period 1 the day after grace and a new period every 30 days', () => {
    expect(lateFeePeriod('2026-10-01', '2026-10-07', 5)).toBe(1);
    expect(lateFeePeriod('2026-10-01', '2026-11-05', 5)).toBe(1);
    expect(lateFeePeriod('2026-10-01', '2026-11-06', 5)).toBe(2);
  });

  it('charges from the first late day with no grace', () => {
    expect(lateFeePeriod('2026-10-01', '2026-10-02', 0)).toBe(1);
  });
});

describe('planLateFees', () => {
  it('charges nothing inside the grace period', () => {
    expect(plan(RATE, [rent()], '2026-10-06')).toEqual([]);
  });

  it('charges the monthly rate on the unpaid capital once grace ends', () => {
    expect(plan(RATE, [rent()], '2026-10-07')).toEqual([
      { sourceChargeId: 'c1', contractId: 'k1', seq: 1, amount: '20.00', description: 'Interés por mora (mes 1): Renta 2026-10' },
    ]);
  });

  it('charges the next period one month later', () => {
    const rows = plan(RATE, [rent(), lateFee(1, 20, '2026-10-07')], '2026-11-06');
    expect(rows).toMatchObject([{ seq: 2, amount: '20.00' }]);
  });

  it('applies a fixed surcharge only once', () => {
    expect(plan(FIXED, [rent()], '2026-10-07')).toEqual([
      { sourceChargeId: 'c1', contractId: 'k1', seq: 1, amount: '50.00', description: 'Recargo por mora: Renta 2026-10' },
    ]);
    expect(plan(FIXED, [rent(), lateFee(1, 50, '2026-10-07')], '2026-12-20')).toEqual([]);
  });

  it('is idempotent for the same charge and period', () => {
    expect(plan(RATE, [rent(), lateFee(1, 20, '2026-10-07')], '2026-10-20')).toEqual([]);
  });

  it('never re-creates a waived period', () => {
    expect(plan(RATE, [rent()], '2026-10-20', 0, [{ sourceChargeId: 'c1', seq: 1, amount: 20 }])).toEqual([]);
  });

  it('caps the accumulated late fees as a percent of the capital, waived ones included', () => {
    const capped: LateFeePolicy = { ...RATE, monthlyRatePercent: 10, capPercent: 15 };
    expect(plan(capped, [rent(), lateFee(1, 100, '2026-10-07')], '2026-11-06')).toMatchObject([{ seq: 2, amount: '50.00' }]);
    expect(plan(capped, [rent()], '2026-11-06', 0, [{ sourceChargeId: 'c1', seq: 1, amount: 100 }])).toMatchObject([{ seq: 2, amount: '50.00' }]);
    expect(plan(capped, [rent(), lateFee(1, 100, '2026-10-07'), lateFee(2, 50, '2026-11-06')], '2026-12-06')).toEqual([]);
  });

  it('caps a fixed surcharge too', () => {
    expect(plan({ ...FIXED, capPercent: 2 }, [rent()], '2026-10-07')).toMatchObject([{ amount: '20.00' }]);
  });

  it('charges interest only on what is still unpaid, oldest debt first', () => {
    const older = rent({ id: 'c0', dueDate: '2026-09-01', amount: 300, description: 'Renta 2026-09' });
    const rows = plan(RATE, [rent(), older], '2026-10-07', 900);
    expect(rows).toEqual([expect.objectContaining({ sourceChargeId: 'c1', amount: '8.00' })]);
  });

  it('skips charges fully paid', () => {
    expect(plan(RATE, [rent()], '2026-10-20', 1000)).toEqual([]);
  });

  it('settles capital before earlier late fees and never charges interest on interest', () => {
    const rows = plan(RATE, [rent(), lateFee(1, 20, '2026-10-07')], '2026-11-06', 1000);
    expect(rows).toEqual([]);
  });

  it('ignores charges not yet due', () => {
    expect(plan(RATE, [rent({ dueDate: '2026-12-01' })], '2026-11-20')).toEqual([]);
  });

  it('rounds to the cent', () => {
    expect(plan({ ...RATE, monthlyRatePercent: 1.5 }, [rent({ amount: 333.33 })], '2026-10-07')).toMatchObject([{ amount: '5.00' }]);
  });

  it('charges only the current period, without backfilling earlier ones', () => {
    expect(plan(RATE, [rent()], '2026-12-10')).toMatchObject([{ seq: 3 }]);
  });
});
