import { and, eq } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { documents, expenseCategories, expenses, payrollRecords } from '@/lib/db/schema';
import { asBatch } from '@/lib/db/batch';
import { centsToAmount, toCents } from '@/lib/finance/common-charge-split';
import { PAYROLL_CATEGORY_NAME, payrollExpenseDescription, payrollIncurredOn, payrollTotalCents, type PayrollAmounts } from './math';

export interface PayrollPosting extends PayrollAmounts {
  orgId:        string;
  userId:       string;
  collaborator: { id: string; propertyId: string; fullName: string; currency: string };
  period:       string;
  paidOn:       string | null;
  document:     typeof documents.$inferInsert | null;
}

async function ensurePayrollCategory(orgId: string): Promise<string> {
  await db.insert(expenseCategories).values({ orgId, name: PAYROLL_CATEGORY_NAME }).onConflictDoNothing();
  const [category] = await db
    .select({ id: expenseCategories.id })
    .from(expenseCategories)
    .where(and(eq(expenseCategories.orgId, orgId), eq(expenseCategories.name, PAYROLL_CATEGORY_NAME)))
    .limit(1);
  return category.id;
}

export async function postPayroll(posting: PayrollPosting): Promise<'created' | 'updated'> {
  const { orgId, collaborator, period } = posting;
  const [categoryId, [existing]] = await Promise.all([
    ensurePayrollCategory(orgId),
    db
      .select({ id: payrollRecords.id, expenseId: payrollRecords.expenseId, documentId: payrollRecords.documentId })
      .from(payrollRecords)
      .where(and(eq(payrollRecords.orgId, orgId), eq(payrollRecords.collaboratorId, collaborator.id), eq(payrollRecords.period, period)))
      .limit(1),
  ]);

  const now = new Date();
  const totalAmount = centsToAmount(payrollTotalCents(posting));
  const expenseFields = {
    propertyId: collaborator.propertyId,
    categoryId,
    amount: totalAmount,
    currency: collaborator.currency,
    description: payrollExpenseDescription(collaborator.fullName, period),
    incurredOn: payrollIncurredOn(period),
    kind: 'ordinary',
    updatedAt: now,
  };
  const recordFields = {
    grossAmount: centsToAmount(toCents(posting.gross)),
    bonuses: centsToAmount(toCents(posting.bonuses)),
    deductions: centsToAmount(toCents(posting.deductions)),
    totalAmount,
    currency: collaborator.currency,
    paidOn: posting.paidOn,
    documentId: posting.document?.id ?? existing?.documentId ?? null,
    updatedAt: now,
  };

  const expenseId = existing?.expenseId ?? crypto.randomUUID();
  const statements: BatchItem<'sqlite'>[] = [];
  if (posting.document) statements.push(db.insert(documents).values(posting.document));
  statements.push(existing?.expenseId
    ? db.update(expenses).set(expenseFields).where(and(eq(expenses.id, expenseId), eq(expenses.orgId, orgId)))
    : db.insert(expenses).values({ id: expenseId, orgId, ...expenseFields }));
  statements.push(existing
    ? db.update(payrollRecords).set({ ...recordFields, expenseId }).where(eq(payrollRecords.id, existing.id))
    : db.insert(payrollRecords).values({ orgId, collaboratorId: collaborator.id, period, ...recordFields, expenseId, createdBy: posting.userId }));

  const batch = asBatch(statements);
  if (batch) await db.batch(batch);
  return existing ? 'updated' : 'created';
}

export async function deletePayrollPosting(orgId: string, record: { id: string; expenseId: string | null }) {
  const statements: BatchItem<'sqlite'>[] = [
    db.delete(payrollRecords).where(and(eq(payrollRecords.id, record.id), eq(payrollRecords.orgId, orgId))),
  ];
  if (record.expenseId) statements.push(db.delete(expenses).where(and(eq(expenses.id, record.expenseId), eq(expenses.orgId, orgId))));
  const batch = asBatch(statements);
  if (batch) await db.batch(batch);
}
