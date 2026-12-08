import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { chartAccounts, journalEntries, journalLines } from '@/lib/db/schema';
import { numberEntries, type JournalLineRow, type LedgerRow, type TrialBalanceRow } from './journal';

export interface PageWindow {
  limit: number;
  offset: number;
}

const lineColumns = {
  entryId: journalEntries.id,
  entryDate: journalEntries.entryDate,
  description: journalEntries.description,
  currency: journalEntries.currency,
  sourceType: journalEntries.sourceType,
  sourceId: journalEntries.sourceId,
  accountCode: chartAccounts.code,
  accountName: chartAccounts.name,
  debitCents: journalLines.debitCents,
  creditCents: journalLines.creditCents,
};

const entryOrder = [asc(journalEntries.entryDate), asc(journalEntries.createdAt), asc(journalEntries.id)];

/** Journal lines of the period, entry by entry. With a window, only that slice of entries is returned. */
export async function journalLinesFor(orgId: string, period: string, window?: PageWindow): Promise<JournalLineRow[]> {
  const inPeriod = and(eq(journalEntries.orgId, orgId), eq(journalEntries.period, period));
  const entryIds = db.select({ id: journalEntries.id }).from(journalEntries).where(inPeriod).orderBy(...entryOrder);
  return db
    .select(lineColumns)
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(chartAccounts, eq(chartAccounts.id, journalLines.accountId))
    .where(and(inPeriod, eq(journalLines.orgId, orgId), window ? inArray(journalLines.entryId, entryIds.limit(window.limit).offset(window.offset)) : undefined))
    .orderBy(...entryOrder, asc(journalLines.lineNo));
}

/** Ledger lines of the period with the running balance (debits minus credits, opening included) per account and currency. */
export async function ledgerLines(orgId: string, period: string, options: { accountId?: string; window?: PageWindow } = {}): Promise<LedgerRow[]> {
  const history = db
    .select({
      ...lineColumns,
      period: sql<string>`${journalEntries.period}`.as('period'),
      lineNo: journalLines.lineNo,
      createdAt: journalEntries.createdAt,
      balanceCents: sql<number>`sum(${journalLines.debitCents} - ${journalLines.creditCents}) over (
        partition by ${journalLines.accountId}, ${journalEntries.currency}
        order by ${journalEntries.entryDate}, ${journalEntries.createdAt}, ${journalEntries.id}, ${journalLines.lineNo}
        rows unbounded preceding)`.as('balance_cents'),
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(chartAccounts, eq(chartAccounts.id, journalLines.accountId))
    .where(and(
      eq(journalLines.orgId, orgId),
      lte(journalEntries.period, period),
      options.accountId ? eq(journalLines.accountId, options.accountId) : undefined,
    ))
    .as('history');

  const query = db
    .select({
      entryId: history.entryId,
      entryDate: history.entryDate,
      description: history.description,
      currency: history.currency,
      sourceType: history.sourceType,
      sourceId: history.sourceId,
      accountCode: history.accountCode,
      accountName: history.accountName,
      debitCents: history.debitCents,
      creditCents: history.creditCents,
      balanceCents: history.balanceCents,
    })
    .from(history)
    .where(eq(history.period, period))
    .orderBy(asc(history.accountCode), asc(history.currency), asc(history.entryDate), asc(history.createdAt), asc(history.entryId), asc(history.lineNo));
  return options.window ? query.limit(options.window.limit).offset(options.window.offset) : query;
}

/** Per account and currency: balance before the period, period debits and credits. */
export async function trialBalance(orgId: string, period: string): Promise<TrialBalanceRow[]> {
  const before = sql`${journalEntries.period} < ${period}`;
  const during = sql`${journalEntries.period} = ${period}`;
  return db
    .select({
      accountCode: chartAccounts.code,
      accountName: chartAccounts.name,
      currency: journalEntries.currency,
      openingCents: sql<number>`coalesce(sum(case when ${before} then ${journalLines.debitCents} - ${journalLines.creditCents} else 0 end), 0)`,
      debitCents: sql<number>`coalesce(sum(case when ${during} then ${journalLines.debitCents} else 0 end), 0)`,
      creditCents: sql<number>`coalesce(sum(case when ${during} then ${journalLines.creditCents} else 0 end), 0)`,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(chartAccounts, eq(chartAccounts.id, journalLines.accountId))
    .where(and(eq(journalLines.orgId, orgId), lte(journalEntries.period, period)))
    .groupBy(chartAccounts.id, journalEntries.currency)
    .orderBy(asc(chartAccounts.code), asc(journalEntries.currency));
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  hasMore: boolean;
}

const windowFor = (page: number, pageSize: number): PageWindow => ({ limit: pageSize + 1, offset: (page - 1) * pageSize });

/** One page of journal entries (all their lines), numbered across the whole period. */
export async function journalPage(orgId: string, period: string, page: number, pageSize: number): Promise<Page<JournalLineRow & { entryNo: number }>> {
  const offset = (page - 1) * pageSize;
  const numbered = numberEntries(await journalLinesFor(orgId, period, windowFor(page, pageSize)), offset);
  const lastNo = offset + pageSize;
  return { items: numbered.filter((line) => line.entryNo <= lastNo), page, pageSize, hasMore: numbered.some((line) => line.entryNo > lastNo) };
}

export async function ledgerPage(orgId: string, period: string, accountId: string | undefined, page: number, pageSize: number): Promise<Page<LedgerRow>> {
  const rows = await ledgerLines(orgId, period, { accountId, window: windowFor(page, pageSize) });
  return { items: rows.slice(0, pageSize), page, pageSize, hasMore: rows.length > pageSize };
}
