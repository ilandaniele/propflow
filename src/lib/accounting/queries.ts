import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { expenseCategories, expenses, journalEntries, payments, periodCloses, tenants } from '@/lib/db/schema';
import type { JournalExpense, JournalPayment } from './entries';
import type { ExistingEntry } from './sync-plan';

export function monthRange(month: string): { start: string; end: string } {
  const [year, mon] = month.split('-').map(Number);
  const next = mon === 12 ? `${year + 1}-01` : `${year}-${String(mon + 1).padStart(2, '0')}`;
  return { start: `${month}-01`, end: `${next}-01` };
}

const generatedEntryOn = (sourceType: 'payment' | 'expense', sourceId: typeof payments.id | typeof expenses.id, orgId: string) =>
  and(eq(journalEntries.orgId, orgId), eq(journalEntries.sourceType, sourceType), eq(journalEntries.sourceId, sourceId));

const existingEntryColumns = {
  entryId: journalEntries.id,
  entryPeriod: journalEntries.period,
  entryFingerprint: journalEntries.fingerprint,
};

type WithEntry<T> = T & { entryId: string | null; entryPeriod: string | null; entryFingerprint: string | null };

/** Approved payments and expenses dated in the month, each with its generated entry wherever it is booked. */
export async function journalSource(orgId: string, month: string): Promise<{ payments: WithEntry<JournalPayment>[]; expenses: WithEntry<JournalExpense>[] }> {
  const { start, end } = monthRange(month);
  const [paymentRows, expenseRows] = await Promise.all([
    db
      .select({
        id: payments.id,
        paidAt: payments.paidAt,
        amount: payments.amount,
        currency: payments.currency,
        method: payments.method,
        tenantName: sql<string | null>`coalesce(${tenants.fullName}, ${payments.tenantName})`,
        reference: payments.reference,
        ...existingEntryColumns,
      })
      .from(payments)
      .leftJoin(tenants, eq(tenants.id, payments.tenantId))
      .leftJoin(journalEntries, generatedEntryOn('payment', payments.id, orgId))
      .where(and(eq(payments.orgId, orgId), eq(payments.status, 'approved'), gte(payments.paidAt, start), lt(payments.paidAt, end)))
      .orderBy(asc(payments.paidAt)),
    db
      .select({
        id: expenses.id,
        incurredOn: expenses.incurredOn,
        amount: expenses.amount,
        currency: expenses.currency,
        description: expenses.description,
        categoryName: expenseCategories.name,
        ...existingEntryColumns,
      })
      .from(expenses)
      .leftJoin(expenseCategories, eq(expenseCategories.id, expenses.categoryId))
      .leftJoin(journalEntries, generatedEntryOn('expense', expenses.id, orgId))
      .where(and(eq(expenses.orgId, orgId), gte(expenses.incurredOn, start), lt(expenses.incurredOn, end)))
      .orderBy(asc(expenses.incurredOn)),
  ]);
  return { payments: paymentRows, expenses: expenseRows };
}

/** Generated (payment or expense) entries booked in the period. */
export async function generatedEntries(orgId: string, period: string): Promise<ExistingEntry[]> {
  return db
    .select({
      id: journalEntries.id,
      sourceType: journalEntries.sourceType,
      sourceId: journalEntries.sourceId,
      period: journalEntries.period,
      fingerprint: journalEntries.fingerprint,
    })
    .from(journalEntries)
    .where(and(eq(journalEntries.orgId, orgId), eq(journalEntries.period, period), inArray(journalEntries.sourceType, ['payment', 'expense'])));
}

export async function closedPeriods(orgId: string): Promise<Set<string>> {
  const rows = await db.select({ period: periodCloses.period }).from(periodCloses).where(eq(periodCloses.orgId, orgId));
  return new Set(rows.map((row) => row.period));
}
