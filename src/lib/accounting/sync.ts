import { and, eq, inArray } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { isUniqueViolation } from '@/lib/db/errors';
import { journalEntries, journalLines } from '@/lib/db/schema';
import { log } from '@/lib/log';
import { periodOf } from '@/lib/period-close/schemas';
import { ensureRoleAccounts } from './accounts';
import { expenseEntry, fingerprint, paymentEntry, type EntryDraft } from './entries';
import { closedPeriods, generatedEntries, journalSource } from './queries';
import { planSync, type ExistingEntry } from './sync-plan';

export type SyncResult =
  | { status: 'closed' }
  | { status: 'missing_accounts' }
  | { status: 'synced'; inserted: number; removed: number; locked: number };

const MAX_IDS_PER_STATEMENT = 90;

/** Entry and line rows for drafts, with ids assigned here so lines can reference their entry in the same batch. */
export function entryRows(orgId: string, drafts: EntryDraft[], createdBy: string | null = null) {
  const entries: Array<typeof journalEntries.$inferInsert> = [];
  const lines: Array<typeof journalLines.$inferInsert> = [];
  for (const draft of drafts) {
    const entryId = crypto.randomUUID();
    entries.push({
      id: entryId,
      orgId,
      entryDate: draft.entryDate,
      period: periodOf(draft.entryDate),
      sourceType: draft.sourceType,
      sourceId: draft.sourceId,
      fingerprint: draft.sourceType === 'manual' ? null : fingerprint(draft),
      description: draft.description,
      currency: draft.currency,
      createdBy,
    });
    draft.lines.forEach((line, index) => lines.push({ orgId, entryId, lineNo: index + 1, ...line }));
  }
  return { entries, lines };
}

export function rowStatements({ entries, lines }: ReturnType<typeof entryRows>): BatchItem<'sqlite'>[] {
  return [
    ...chunk(entries, rowsPerInsert(journalEntries)).map((part) => db.insert(journalEntries).values(part)),
    ...chunk(lines, rowsPerInsert(journalLines)).map((part) => db.insert(journalLines).values(part)),
  ];
}

export function insertStatements(orgId: string, drafts: EntryDraft[], createdBy: string | null = null): BatchItem<'sqlite'>[] {
  return rowStatements(entryRows(orgId, drafts, createdBy));
}

function existingFor(sources: Array<{ entryId: string | null; entryPeriod: string | null; entryFingerprint: string | null; id: string }>, sourceType: string): ExistingEntry[] {
  return sources
    .filter((source) => source.entryId !== null)
    .map((source) => ({ id: source.entryId!, sourceType, sourceId: source.id, period: source.entryPeriod!, fingerprint: source.entryFingerprint }));
}

/**
 * Materializes the period's generated entries (one balanced entry per approved payment and per
 * expense) so the books read persisted data. Idempotent; never writes into a closed period.
 */
export async function syncJournal(orgId: string, period: string): Promise<SyncResult> {
  const closed = await closedPeriods(orgId);
  if (closed.has(period)) return { status: 'closed' };

  const accounts = await ensureRoleAccounts(orgId);
  if (!accounts) return { status: 'missing_accounts' };

  const [source, inPeriod] = await Promise.all([journalSource(orgId, period), generatedEntries(orgId, period)]);
  const existingById = new Map(
    [...inPeriod, ...existingFor(source.payments, 'payment'), ...existingFor(source.expenses, 'expense')].map((entry) => [entry.id, entry]),
  );
  const plan = planSync({
    period,
    desired: [...source.payments.map((p) => paymentEntry(p, accounts)), ...source.expenses.map((e) => expenseEntry(e, accounts))],
    existing: [...existingById.values()],
    closedPeriods: closed,
  });

  const batch = asBatch([
    ...chunk(plan.remove, MAX_IDS_PER_STATEMENT).map((ids) =>
      db.delete(journalEntries).where(and(eq(journalEntries.orgId, orgId), inArray(journalEntries.id, ids))),
    ),
    ...insertStatements(orgId, plan.insert),
  ]);
  if (batch) {
    try {
      await db.batch(batch);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      log.warn('[accounting.sync] concurrent sync already booked the period', { period });
    }
  }
  return { status: 'synced', inserted: plan.insert.length, removed: plan.remove.length, locked: plan.locked.length };
}
