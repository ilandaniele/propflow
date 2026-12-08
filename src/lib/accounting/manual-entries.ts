import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { asBatch } from '@/lib/db/batch';
import { chartAccounts, journalEntries } from '@/lib/db/schema';
import { findClosedPeriod } from '@/lib/period-close/queries';
import type { ManualEntrySchema } from './schemas';
import { entryRows, rowStatements } from './sync';

export type ManualEntryInput = z.infer<typeof ManualEntrySchema>;

export type CreateManualEntryResult =
  | { status: 'created'; id: string }
  | { status: 'period_closed'; period: string }
  | { status: 'invalid_account' };

export type DeleteManualEntryResult =
  | { status: 'deleted' | 'not_found' | 'not_manual' }
  | { status: 'period_closed'; period: string };

export async function createManualEntry(orgId: string, createdBy: string, input: ManualEntryInput): Promise<CreateManualEntryResult> {
  const accountIds = [...new Set(input.lines.map((line) => line.accountId))];
  const [closedPeriod, ownAccounts] = await Promise.all([
    findClosedPeriod(orgId, [input.entryDate]),
    db
      .select({ id: chartAccounts.id })
      .from(chartAccounts)
      .where(and(eq(chartAccounts.orgId, orgId), eq(chartAccounts.active, true), inArray(chartAccounts.id, accountIds))),
  ]);
  if (closedPeriod) return { status: 'period_closed', period: closedPeriod };
  if (ownAccounts.length !== accountIds.length) return { status: 'invalid_account' };

  const rows = entryRows(orgId, [{ ...input, sourceType: 'manual', sourceId: null }], createdBy);
  await db.batch(asBatch(rowStatements(rows))!);
  return { status: 'created', id: rows.entries[0].id! };
}

export async function deleteManualEntry(orgId: string, id: string): Promise<DeleteManualEntryResult> {
  const [entry] = await db
    .select({ sourceType: journalEntries.sourceType, entryDate: journalEntries.entryDate })
    .from(journalEntries)
    .where(and(eq(journalEntries.orgId, orgId), eq(journalEntries.id, id)))
    .limit(1);
  if (!entry) return { status: 'not_found' };
  if (entry.sourceType !== 'manual') return { status: 'not_manual' };
  const closedPeriod = await findClosedPeriod(orgId, [entry.entryDate]);
  if (closedPeriod) return { status: 'period_closed', period: closedPeriod };
  await db.delete(journalEntries).where(and(eq(journalEntries.orgId, orgId), eq(journalEntries.id, id)));
  return { status: 'deleted' };
}
