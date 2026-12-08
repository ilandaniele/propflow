import { describe, it, expect } from 'vitest';
import {
  bookingChargeAmount,
  bookingRuleViolation,
  canRevertCharge,
  slotStartsAt,
} from '@/lib/amenities/booking-rules';

describe('slotStartsAt', () => {
  it('reads the slot on the Lima clock (UTC-5)', () => {
    expect(slotStartsAt('2026-03-10', '18:30').toISOString()).toBe('2026-03-10T23:30:00.000Z');
  });
});

describe('canRevertCharge — cancellation window', () => {
  const start = slotStartsAt('2026-03-10', '18:00');
  const hoursBefore = (hours: number) => new Date(start.getTime() - hours * 3_600_000);

  it('reverts when cancelling earlier than the window', () => {
    expect(canRevertCharge('2026-03-10', '18:00', 24, hoursBefore(25))).toBe(true);
  });

  it('reverts exactly at the window edge', () => {
    expect(canRevertCharge('2026-03-10', '18:00', 24, hoursBefore(24))).toBe(true);
  });

  it('keeps the charge once inside the window', () => {
    expect(canRevertCharge('2026-03-10', '18:00', 24, hoursBefore(23))).toBe(false);
  });

  it('with a zero-hour window reverts until the slot starts, never after', () => {
    expect(canRevertCharge('2026-03-10', '18:00', 0, hoursBefore(0))).toBe(true);
    expect(canRevertCharge('2026-03-10', '18:00', 0, hoursBefore(-1))).toBe(false);
  });
});

describe('bookingRuleViolation — per-unit rules', () => {
  const base = { monthlyLimit: 2, bookingsThisMonth: 0, overdue: 0 };

  it('passes when under the monthly limit and up to date', () => {
    expect(bookingRuleViolation({ ...base, bookingsThisMonth: 1 })).toBeNull();
  });

  it('blocks once the unit used its monthly limit', () => {
    expect(bookingRuleViolation({ ...base, bookingsThisMonth: 2 })).toBe('monthly_limit');
    expect(bookingRuleViolation({ ...base, bookingsThisMonth: 3 })).toBe('monthly_limit');
  });

  it('has no monthly limit when it is not set', () => {
    expect(bookingRuleViolation({ ...base, monthlyLimit: null, bookingsThisMonth: 99 })).toBeNull();
  });

  it('blocks a delinquent unit, ahead of the monthly limit', () => {
    expect(bookingRuleViolation({ ...base, overdue: 0.01 })).toBe('delinquent');
    expect(bookingRuleViolation({ ...base, bookingsThisMonth: 5, overdue: 100 })).toBe('delinquent');
  });
});

describe('bookingChargeAmount', () => {
  it('adds fee and deposit as a 2-decimal money string', () => {
    expect(bookingChargeAmount('50.5', '100')).toBe('150.50');
  });

  it('is null for a free space with no deposit', () => {
    expect(bookingChargeAmount('0', '0.00')).toBeNull();
  });
});
