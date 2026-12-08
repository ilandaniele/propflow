import { db } from '@/lib/db';
import { activityEvents } from '@/lib/db/schema';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { log } from '@/lib/log';
import { moduleOf, type ActivityAction } from './actions';

export type ActivityInput = {
  orgId: string;
  actorId: string;
  action: ActivityAction;
  resourceType: string;
  resourceId?: string;
  summary?: string;
};

const SUMMARY_MAX = 200;

export function toActivityRow(input: ActivityInput) {
  return {
    ...input,
    module: moduleOf(input.action),
    resourceId: input.resourceId ?? null,
    summary: input.summary?.slice(0, SUMMARY_MAX) ?? null,
  };
}

/** Appends audit events; failures are logged, never thrown, so the audited action still succeeds. */
export async function recordActivity(input: ActivityInput | ActivityInput[]): Promise<void> {
  const rows = (Array.isArray(input) ? input : [input]).map(toActivityRow);
  if (rows.length === 0) return;
  try {
    const batch = asBatch(chunk(rows, rowsPerInsert(activityEvents)).map((part) => db.insert(activityEvents).values(part)));
    if (batch) await db.batch(batch);
  } catch (e) {
    log.warn('[recordActivity] insert failed', { action: rows[0].action, error: e instanceof Error ? e.message : 'unknown' });
  }
}
