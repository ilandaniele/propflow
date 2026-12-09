import { and, asc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { billingNotices } from '@/lib/db/schema';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { MAX_NOTICE_ATTEMPTS, STALE_PENDING_MS, type BillingNoticeChannel, type BillingNoticeKind } from './billing-notice-plan';

export interface NoticeClaim {
  orgId: string;
  kind: BillingNoticeKind;
  targetId: string;
  tenantId: string | null;
  status?: 'pending' | 'skipped';
}

export interface NoticeOutcome {
  id: string;
  status: 'sent' | 'failed' | 'skipped';
  channel: BillingNoticeChannel | null;
  error: string | null;
}

/** Ledger rows worth another send: `failed` with attempts left, or `pending` since a run that died before recording. */
export function retryableNotice(now: Date): SQL | undefined {
  return and(
    lt(billingNotices.attempts, MAX_NOTICE_ATTEMPTS),
    or(
      eq(billingNotices.status, 'failed'),
      and(eq(billingNotices.status, 'pending'), lt(billingNotices.updatedAt, new Date(now.getTime() - STALE_PENDING_MS))),
    ),
  );
}

/**
 * Inserts one ledger row per (org, kind, target); rows that already exist are left alone.
 * Returns the ledger id of each row this call created, keyed by `kind:targetId`.
 */
export async function claimNotices(claims: readonly NoticeClaim[]): Promise<Map<string, string>> {
  const claimed = new Map<string, string>();
  for (const group of chunk(claims, rowsPerInsert(billingNotices))) {
    const rows = await db
      .insert(billingNotices)
      .values(group.map((c) => ({ ...c, status: c.status ?? 'pending', attempts: c.status === 'skipped' ? 0 : 1 })))
      .onConflictDoNothing()
      .returning({ id: billingNotices.id, kind: billingNotices.kind, targetId: billingNotices.targetId });
    for (const row of rows) claimed.set(`${row.kind}:${row.targetId}`, row.id);
  }
  return claimed;
}

/** Records each outcome, one UPDATE per distinct (status, channel, error). */
export async function recordNoticeOutcomes(outcomes: readonly NoticeOutcome[]): Promise<void> {
  const groups = new Map<string, NoticeOutcome[]>();
  for (const o of outcomes) {
    const key = `${o.status}:${o.channel ?? ''}:${o.error ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const now = new Date();
  const batch = asBatch([...groups.values()].map((group) =>
    db
      .update(billingNotices)
      .set({ status: group[0].status, channel: group[0].channel, error: group[0].error, updatedAt: now })
      .where(inArray(billingNotices.id, group.map((o) => o.id))),
  ));
  if (batch) await db.batch(batch);
}

/**
 * Takes over retryable rows (see `retryableNotice`): back to `pending` with one more attempt. The UPDATE is the lock,
 * so a concurrent run sees a fresh `pending` row and gets nothing. Returns the ids this call took over.
 */
export async function reclaimNotices(ids: readonly string[], now: Date = new Date()): Promise<Set<string>> {
  const reclaimed = new Set<string>();
  for (const group of chunk(ids, 50)) {
    const rows = await db
      .update(billingNotices)
      .set({ status: 'pending', attempts: sql`${billingNotices.attempts} + 1`, updatedAt: now })
      .where(and(inArray(billingNotices.id, group), retryableNotice(now)))
      .returning({ id: billingNotices.id });
    for (const row of rows) reclaimed.add(row.id);
  }
  return reclaimed;
}

/** Claims a fresh row or, when one exists, takes it over if it is retryable. `retry` tells the two apart. */
export async function claimOrRetryNotice(claim: NoticeClaim, now: Date = new Date()): Promise<{ id: string; retry: boolean } | null> {
  const key = `${claim.kind}:${claim.targetId}`;
  const fresh = (await claimNotices([claim])).get(key);
  if (fresh) return { id: fresh, retry: false };
  const [existing] = await db
    .select({ id: billingNotices.id })
    .from(billingNotices)
    .where(and(eq(billingNotices.orgId, claim.orgId), eq(billingNotices.kind, claim.kind), eq(billingNotices.targetId, claim.targetId)))
    .limit(1);
  if (!existing) return null;
  return (await reclaimNotices([existing.id], now)).has(existing.id) ? { id: existing.id, retry: true } : null;
}

/** Oldest retryable rows of a kind, for sweeps that re-drive notices nobody else retriggers. */
export function listRetryableNotices(kind: BillingNoticeKind, limit: number, now: Date = new Date()) {
  return db
    .select({ orgId: billingNotices.orgId, targetId: billingNotices.targetId })
    .from(billingNotices)
    .where(and(eq(billingNotices.kind, kind), retryableNotice(now)))
    .orderBy(asc(billingNotices.updatedAt))
    .limit(limit);
}
