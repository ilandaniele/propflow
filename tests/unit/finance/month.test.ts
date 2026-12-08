import { describe, it, expect } from 'vitest';
import { currentMonth, isCalendarDate, monthBounds, MONTH_PATTERN, shiftMonth } from '@/lib/finance/month';

describe('month helpers', () => {
  it('names the current month on the Lima calendar (UTC-5)', () => {
    expect(currentMonth(new Date('2026-12-01T04:59:59Z'))).toBe('2026-11');
    expect(currentMonth(new Date('2026-12-01T05:00:00Z'))).toBe('2026-12');
    expect(currentMonth(new Date('2027-01-01T03:00:00Z'))).toBe('2026-12');
  });

  it('returns half-open date bounds, rolling over the year', () => {
    expect(monthBounds('2026-11')).toEqual({ start: '2026-11-01', end: '2026-12-01' });
    expect(monthBounds('2026-12')).toEqual({ start: '2026-12-01', end: '2027-01-01' });
  });

  it('shifts months across year boundaries', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-11', 2)).toBe('2027-01');
  });

  it('accepts only YYYY-MM with a valid month', () => {
    expect(MONTH_PATTERN.test('2026-02')).toBe(true);
    for (const bad of ['2026-00', '2026-13', '2026-2', '26-02', '2026-02-01', '']) expect(MONTH_PATTERN.test(bad)).toBe(false);
  });

  it('accepts only real calendar days', () => {
    for (const good of ['2026-02-28', '2028-02-29', '2026-12-31']) expect(isCalendarDate(good)).toBe(true);
    for (const bad of ['2026-02-31', '2026-02-29', '2026-04-31', '2026-00-10', '2026-13-01', '2026-01-00', 'tomorrow']) expect(isCalendarDate(bad)).toBe(false);
  });
});
