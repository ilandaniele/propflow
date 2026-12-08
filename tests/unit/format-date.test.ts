import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from '@/lib/format-date';

describe('formatDate', () => {
  it('formats a date-only ISO string without timezone shift', () => {
    expect(formatDate('2026-12-08')).toBe('08/12/2026');
    expect(formatDate('2026-01-01')).toBe('01/01/2026');
  });

  it('formats a full ISO timestamp in Lima time', () => {
    expect(formatDate('2026-12-08T15:30:00.000Z')).toBe('08/12/2026');
  });

  it('formats a Date object and an epoch number', () => {
    expect(formatDate(new Date('2026-03-05T12:00:00Z'))).toBe('05/03/2026');
    expect(formatDate(Date.UTC(2026, 2, 5, 12))).toBe('05/03/2026');
  });

  it('uses the Lima day near midnight UTC', () => {
    expect(formatDate('2026-12-09T03:00:00.000Z')).toBe('08/12/2026');
    expect(formatDate('2026-12-09T05:00:00.000Z')).toBe('09/12/2026');
    expect(formatDate('2026-01-01T00:00:00.000Z')).toBe('31/12/2025');
  });

  it('returns an empty string for null, undefined, empty and invalid input', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate(undefined)).toBe('');
    expect(formatDate('')).toBe('');
    expect(formatDate('not-a-date')).toBe('');
    expect(formatDate(new Date('invalid'))).toBe('');
  });
});

describe('formatDateTime', () => {
  it('formats date and 24h time in Lima time', () => {
    expect(formatDateTime('2026-12-08T15:30:00.000Z')).toBe('08/12/2026 10:30');
    expect(formatDateTime(new Date('2026-12-09T04:59:00Z'))).toBe('08/12/2026 23:59');
  });

  it('renders midnight as 00:00', () => {
    expect(formatDateTime('2026-12-09T05:00:00.000Z')).toBe('09/12/2026 00:00');
  });

  it('returns an empty string for null and invalid input', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('garbage')).toBe('');
  });
});
