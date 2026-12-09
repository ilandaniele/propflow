import { describe, it, expect } from 'vitest';
import { isRetryable, STALE_PENDING_MS } from '@/lib/einvoice/retry';

const now = new Date('2026-12-01T12:00:00Z');
const row = (over: Partial<Parameters<typeof isRetryable>[0]>) => ({
  provider: 'openfactura', status: 'error', providerToken: null, updatedAt: now, ...over,
});

describe('isRetryable', () => {
  it('retries an error', () => {
    expect(isRetryable(row({ status: 'error' }), now)).toBe(true);
  });

  it('retries a rejection that has no SII token, but not one SII itself issued', () => {
    expect(isRetryable(row({ status: 'rejected', providerToken: null }), now)).toBe(true);
    expect(isRetryable(row({ status: 'rejected', providerToken: 'tok' }), now)).toBe(false);
  });

  it('retries a pending row only once it is stale', () => {
    expect(isRetryable(row({ status: 'pending', updatedAt: new Date(now.getTime() - 60_000) }), now)).toBe(false);
    expect(isRetryable(row({ status: 'pending', updatedAt: new Date(now.getTime() - STALE_PENDING_MS) }), now)).toBe(true);
  });

  it('never retries delivered documents or other providers', () => {
    expect(isRetryable(row({ status: 'sent' }), now)).toBe(false);
    expect(isRetryable(row({ status: 'accepted' }), now)).toBe(false);
    expect(isRetryable(row({ provider: 'sandbox', status: 'error' }), now)).toBe(false);
  });
});
