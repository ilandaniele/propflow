import { fingerprint, type EntryDraft } from './entries';

export interface ExistingEntry {
  id: string;
  sourceType: string;
  sourceId: string | null;
  period: string;
  fingerprint: string | null;
}

export interface SyncPlan {
  remove: string[];
  insert: EntryDraft[];
  /** Drafts whose current entry sits in a closed period: left untouched. */
  locked: EntryDraft[];
}

const sourceKey = (type: string, id: string | null) => `${type}:${id}`;

/**
 * Diffs the entries a period should hold (one per approved payment or expense) against the
 * generated entries already stored. Closed periods are never written: nothing in them is
 * removed or replaced, and a closed target period yields an empty plan.
 */
export function planSync(input: {
  period: string;
  desired: EntryDraft[];
  existing: ExistingEntry[];
  closedPeriods: ReadonlySet<string>;
}): SyncPlan {
  const plan: SyncPlan = { remove: [], insert: [], locked: [] };
  if (input.closedPeriods.has(input.period)) return plan;

  const existingBySource = new Map(input.existing.map((entry) => [sourceKey(entry.sourceType, entry.sourceId), entry]));
  const desiredKeys = new Set<string>();

  for (const draft of input.desired) {
    const key = sourceKey(draft.sourceType, draft.sourceId);
    desiredKeys.add(key);
    const current = existingBySource.get(key);
    if (current?.fingerprint === fingerprint(draft)) continue;
    if (current && input.closedPeriods.has(current.period)) {
      plan.locked.push(draft);
      continue;
    }
    if (current) plan.remove.push(current.id);
    plan.insert.push(draft);
  }

  for (const entry of input.existing) {
    const stale = entry.period === input.period && !desiredKeys.has(sourceKey(entry.sourceType, entry.sourceId));
    if (stale) plan.remove.push(entry.id);
  }
  return plan;
}
