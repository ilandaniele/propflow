/** A pending row older than this lost its result (crash or timeout after the provider call). */
export const STALE_PENDING_MS = 10 * 60 * 1000;

/** The SII status poll gives up after this many failed lookups (hourly cron, so about two days). */
export const STATUS_MAX_ATTEMPTS = 48;

export interface RetryCandidate {
  provider: string;
  status: string;
  providerToken: string | null;
  updatedAt: Date;
}

/**
 * An OpenFactura document can be sent again with its own id as Idempotency-Key when it failed
 * before SII saw it (error, or rejected by the provider with no token) or when its result was lost.
 * A rejection by SII itself carries a token and is final.
 */
export function isRetryable(row: RetryCandidate, now: Date = new Date()): boolean {
  if (row.provider !== 'openfactura') return false;
  if (row.status === 'error') return true;
  if (row.status === 'rejected') return row.providerToken === null;
  if (row.status === 'pending') return now.getTime() - row.updatedAt.getTime() >= STALE_PENDING_MS;
  return false;
}
