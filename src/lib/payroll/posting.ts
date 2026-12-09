import { and, eq } from 'drizzle-orm';
import type { BatchItem } from 'drizzle-orm/batch';
import { db } from '@/lib/db';
import { documents, expenseCategories, expenses, payrollRecords } from '@/lib/db/schema';
import { asBatch } from '@/lib/db/batch';
import { DOCUMENTS_BUCKET } from '@/lib/documents/upload';
import { centsToAmount, toCents } from '@/lib/finance/common-charge-split';
import { log } from '@/lib/log';
import { deleteImage } from '@/lib/storage';
import { PAYROLL_CATEGORY_NAME, payrollExpenseDescription, payrollIncurredOn, payrollTotalCents, type PayrollAmounts } from './math';
import { findPayrollRecordForPeriod, type PayrollRecordRef } from './queries';

export class PayrollConflictError extends Error {
  constructor() {
    super('PAYROLL_CONFLICT');
    this.name = 'PayrollConflictError';
  }
}

export interface PostedPayroll {
  outcome:              'created' | 'updated';
  replacedReceiptPath:  string | null;
}

export async function discardReceiptObject(storagePath: string | null | undefined) {
  if (!storagePath) return;
  try {
    await deleteImage(DOCUMENTS_BUCKET, storagePath);
  } catch {
    log.warn('payroll receipt object delete failed');
  }
}

/** Undoes an uploaded receipt that never got linked to a payroll record. */
export async function discardUploadedReceipt(orgId: string, document: typeof documents.$inferInsert) {
  try {
    await db.delete(documents).where(and(eq(documents.id, document.id as string), eq(documents.orgId, orgId)));
  } catch {
    log.warn('payroll receipt row delete failed');
  }
  await discardReceiptObject(document.storagePath);
}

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

export async function postPayroll(posting: PayrollPosting): Promise<PostedPayroll> {
  const { orgId, collaborator, period } = posting;
  const [categoryId, existing] = await Promise.all([
    ensurePayrollCategory(orgId),
    findPayrollRecordForPeriod(orgId, collaborator.id, period),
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
  const replacedDocumentId = posting.document && existing?.documentId ? existing.documentId : null;
  const statements: BatchItem<'sqlite'>[] = [];
  const guardedUpdates: number[] = [];
  if (posting.document) statements.push(db.insert(documents).values(posting.document));
  if (existing?.expenseId) guardedUpdates.push(statements.length);
  statements.push(existing?.expenseId
    ? db.update(expenses).set(expenseFields).where(and(eq(expenses.id, expenseId), eq(expenses.orgId, orgId))).returning({ id: expenses.id })
    : db.insert(expenses).values({ id: expenseId, orgId, ...expenseFields }));
  if (existing) guardedUpdates.push(statements.length);
  statements.push(existing
    ? db.update(payrollRecords).set({ ...recordFields, expenseId }).where(and(eq(payrollRecords.id, existing.id), eq(payrollRecords.orgId, orgId))).returning({ id: payrollRecords.id })
    : db.insert(payrollRecords).values({ orgId, collaboratorId: collaborator.id, period, ...recordFields, expenseId, createdBy: posting.userId }));
  if (replacedDocumentId) statements.push(db.delete(documents).where(and(eq(documents.id, replacedDocumentId), eq(documents.orgId, orgId))));

  const batch = asBatch(statements);
  if (!batch) return { outcome: 'created', replacedReceiptPath: null };
  const results = (await db.batch(batch)) as unknown as unknown[][];
  if (guardedUpdates.some((index) => results[index].length === 0)) throw new PayrollConflictError();
  return { outcome: existing ? 'updated' : 'created', replacedReceiptPath: replacedDocumentId ? existing?.receiptPath ?? null : null };
}

export async function deletePayrollPosting(orgId: string, record: Pick<PayrollRecordRef, 'id' | 'expenseId' | 'documentId' | 'receiptPath'>) {
  const statements: BatchItem<'sqlite'>[] = [
    db.delete(payrollRecords).where(and(eq(payrollRecords.id, record.id), eq(payrollRecords.orgId, orgId))),
  ];
  if (record.expenseId) statements.push(db.delete(expenses).where(and(eq(expenses.id, record.expenseId), eq(expenses.orgId, orgId))));
  if (record.documentId) statements.push(db.delete(documents).where(and(eq(documents.id, record.documentId), eq(documents.orgId, orgId))));
  const batch = asBatch(statements);
  if (batch) await db.batch(batch);
  await discardReceiptObject(record.receiptPath);
}
