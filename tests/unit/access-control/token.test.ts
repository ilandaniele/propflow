import { describe, it, expect } from 'vitest';
import { ACCESS_TOKEN_TTL_MS, decodeAccessToken, encodeAccessToken, extractAccessToken } from '@/lib/access-control/token';
import { isContractActiveOn } from '@/lib/access-control/evaluate';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';
const CONTRACT = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-12-08T15:00:00Z');

describe('access token', () => {
  it('round-trips the contract id for the issuing org', () => {
    const token = encodeAccessToken(ORG, CONTRACT, NOW);
    expect(token).toMatch(/^pfa1_[A-Za-z0-9_-]+$/);
    expect(decodeAccessToken(token, ORG, NOW)).toEqual({ ok: true, contractId: CONTRACT });
  });

  it('rejects a code signed for another org', () => {
    const token = encodeAccessToken(OTHER_ORG, CONTRACT, NOW);
    expect(decodeAccessToken(token, ORG, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a tampered code', () => {
    const token = encodeAccessToken(ORG, CONTRACT, NOW);
    const last = token.at(-1) === 'A' ? 'B' : 'A';
    expect(decodeAccessToken(token.slice(0, -1) + last, ORG, NOW)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects garbage', () => {
    expect(decodeAccessToken('hello', ORG, NOW).ok).toBe(false);
    expect(decodeAccessToken('pfa1_short', ORG, NOW).ok).toBe(false);
  });

  it('expires after the TTL', () => {
    const token = encodeAccessToken(ORG, CONTRACT, NOW);
    const later = new Date(NOW.getTime() + ACCESS_TOKEN_TTL_MS + 60_000);
    expect(decodeAccessToken(token, ORG, later)).toEqual({ ok: false, reason: 'expired' });
  });

  it('extracts the code from a verify URL or raw input', () => {
    expect(extractAccessToken('https://app.example/dashboard/concierge/access?code=pfa1_abc')).toBe('pfa1_abc');
    expect(extractAccessToken('  pfa1_abc  ')).toBe('pfa1_abc');
  });
});

describe('isContractActiveOn', () => {
  const base = { status: 'active', startDate: '2026-01-01', endDate: '2026-12-31' };

  it('accepts an active contract within its dates', () => {
    expect(isContractActiveOn(base, '2026-12-08')).toBe(true);
    expect(isContractActiveOn({ ...base, endDate: null }, '2030-01-01')).toBe(true);
    expect(isContractActiveOn(base, '2026-12-31')).toBe(true);
  });

  it('rejects ended, terminated or not-yet-started contracts', () => {
    expect(isContractActiveOn(base, '2027-01-01')).toBe(false);
    expect(isContractActiveOn({ ...base, status: 'expired' }, '2026-12-08')).toBe(false);
    expect(isContractActiveOn({ ...base, status: 'terminated' }, '2026-12-08')).toBe(false);
    expect(isContractActiveOn(base, '2025-12-31')).toBe(false);
  });
});
