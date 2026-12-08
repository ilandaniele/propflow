import { describe, it, expect } from 'vitest';
import { averageOneDecimal, delinquencyRate } from '@/lib/dashboard/indicators';

describe('delinquencyRate', () => {
  it('returns 0 when there are no active tenants', () => {
    expect(delinquencyRate(0, 0)).toBe(0);
    expect(delinquencyRate(3, 0)).toBe(0);
  });

  it('rounds to the nearest whole percent', () => {
    expect(delinquencyRate(1, 3)).toBe(33);
    expect(delinquencyRate(2, 3)).toBe(67);
    expect(delinquencyRate(1, 4)).toBe(25);
  });

  it('caps at 100 when overdue tenants exceed active ones', () => {
    expect(delinquencyRate(5, 2)).toBe(100);
  });
});

describe('averageOneDecimal', () => {
  it('returns null when there is nothing to average', () => {
    expect(averageOneDecimal(0, 0)).toBeNull();
  });

  it('rounds to one decimal', () => {
    expect(averageOneDecimal(10, 3)).toBe(3.3);
    expect(averageOneDecimal(5, 2)).toBe(2.5);
    expect(averageOneDecimal(4, 1)).toBe(4);
  });
});
