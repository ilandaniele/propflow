'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { payrollCollaborators, properties } from '@/lib/db/schema';
import { requirePayrollStaff } from '@/lib/auth/guards';
import { Errors, err, ok, type ActionResult } from '@/lib/errors';
import { isUniqueViolation } from '@/lib/db/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { getSignedUrl } from '@/lib/storage';
import { closedPeriodError } from '@/lib/period-close/guard';
import { DOCUMENTS_BUCKET, fileBaseName, storeDocumentFile } from '@/lib/documents/upload';
import { centsToAmount, toCents } from '@/lib/finance/common-charge-split';
import { payrollIncurredOn } from '@/lib/payroll/math';
import { findCollaborator, findPayrollReceipt, findPayrollRecord, findPayrollRecordForPeriod } from '@/lib/payroll/queries';
import { PayrollConflictError, deletePayrollPosting, discardReceiptObject, discardUploadedReceipt, postPayroll } from '@/lib/payroll/posting';
import {
  CollaboratorActiveSchema,
  CreateCollaboratorSchema,
  PayrollRecordIdSchema,
  RecordPayrollSchema,
  UpdateCollaboratorSchema,
} from '@/lib/schemas/payroll';

const PAYROLL_PATH = '/dashboard/finance/payroll';
const RECEIPT_URL_TTL_S = 300;

type Authorized<T> = { ok: true; userId: string; orgId: string; data: T } | { ok: false; result: ActionResult<never> };

async function authorize<S extends z.ZodTypeAny>(
  schema: S,
  formData: FormData,
  action: string,
): Promise<Authorized<z.infer<S>>> {
  let ctx;
  try { ctx = await requirePayrollStaff(); } catch { return { ok: false, result: Errors.UNAUTHORIZED() }; }

  if (!mutationRateLimit(ctx.userId, action).success) return { ok: false, result: Errors.RATE_LIMITED() };

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, result: Errors.VALIDATION_ERROR(parsed.error.flatten()) };
  return { ok: true, userId: ctx.userId, orgId: ctx.orgId, data: parsed.data };
}

function revalidatePayroll() {
  revalidatePath(PAYROLL_PATH);
  revalidatePath('/dashboard/finance');
}

function collaboratorValues(data: Omit<z.infer<typeof UpdateCollaboratorSchema>, 'id'>) {
  return {
    fullName: data.full_name,
    position: data.position,
    documentNumber: data.document_number ?? null,
    startDate: data.start_date,
    baseSalary: centsToAmount(toCents(data.base_salary)),
    currency: data.currency,
  };
}

export async function createCollaborator(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(CreateCollaboratorSchema, formData, 'create-collaborator');
  if (!auth.ok) return auth.result;
  const { property_id, ...fields } = auth.data;

  const [property] = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, property_id), eq(properties.orgId, auth.orgId))).limit(1);
  if (!property) return Errors.NOT_FOUND();

  await db.insert(payrollCollaborators).values({ orgId: auth.orgId, propertyId: property_id, ...collaboratorValues(fields) });

  log.adminAction(auth.userId, 'create_payroll_collaborator', 'payroll_collaborator');
  revalidatePayroll();
  return ok(undefined);
}

export async function updateCollaborator(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(UpdateCollaboratorSchema, formData, 'update-collaborator');
  if (!auth.ok) return auth.result;

  const [updated] = await db.update(payrollCollaborators)
    .set({ ...collaboratorValues(auth.data), updatedAt: new Date() })
    .where(and(eq(payrollCollaborators.id, auth.data.id), eq(payrollCollaborators.orgId, auth.orgId)))
    .returning({ id: payrollCollaborators.id });
  if (!updated) return Errors.NOT_FOUND();

  log.adminAction(auth.userId, 'update_payroll_collaborator', 'payroll_collaborator', updated.id);
  revalidatePayroll();
  return ok(undefined);
}

export async function setCollaboratorActive(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(CollaboratorActiveSchema, formData, 'set-collaborator-active');
  if (!auth.ok) return auth.result;

  const [updated] = await db.update(payrollCollaborators)
    .set({ active: auth.data.active, updatedAt: new Date() })
    .where(and(eq(payrollCollaborators.id, auth.data.id), eq(payrollCollaborators.orgId, auth.orgId)))
    .returning({ id: payrollCollaborators.id });
  if (!updated) return Errors.NOT_FOUND();

  log.adminAction(auth.userId, auth.data.active ? 'activate_payroll_collaborator' : 'deactivate_payroll_collaborator', 'payroll_collaborator', updated.id);
  revalidatePayroll();
  return ok(undefined);
}

export async function recordPayroll(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(RecordPayrollSchema, formData, 'record-payroll');
  if (!auth.ok) return auth.result;
  const { collaborator_id, period, gross_amount, bonuses, deductions, paid_on, receipt } = auth.data;

  const collaborator = await findCollaborator(auth.orgId, collaborator_id);
  if (!collaborator) return Errors.NOT_FOUND();
  if (!collaborator.active) return err('INACTIVE', 'The collaborator is inactive');

  const existing = await findPayrollRecordForPeriod(auth.orgId, collaborator.id, period);
  const closed = await closedPeriodError(auth.orgId, [payrollIncurredOn(period), existing?.expenseIncurredOn]);
  if (closed) return closed;

  let document = null;
  if (receipt) {
    const stored = await storeDocumentFile(
      { orgId: auth.orgId, userId: auth.userId, entity: 'property', entityId: collaborator.propertyId, category: 'other', expiresOn: null, visibleToTenant: false },
      receipt,
      fileBaseName(receipt.name),
    );
    if ('error' in stored) {
      return stored.error === 'type'
        ? Errors.VALIDATION_ERROR({ formErrors: ['Unsupported file type'], fieldErrors: {} })
        : Errors.INTERNAL();
    }
    document = stored.row;
  }

  let posted;
  try {
    posted = await postPayroll({
      orgId: auth.orgId,
      userId: auth.userId,
      collaborator,
      period,
      gross: gross_amount,
      bonuses,
      deductions,
      paidOn: paid_on ?? null,
      document,
    });
  } catch (e) {
    if (document) await discardUploadedReceipt(auth.orgId, document);
    if (isUniqueViolation(e) || e instanceof PayrollConflictError) return Errors.CONFLICT('This month was already recorded for the collaborator');
    log.error('[recordPayroll] db error', { code: e instanceof Error ? e.name : 'unknown' });
    return Errors.INTERNAL();
  }
  await discardReceiptObject(posted.replacedReceiptPath);

  log.adminAction(auth.userId, 'record_payroll', 'payroll_collaborator', collaborator.id);
  revalidatePayroll();
  return ok(undefined);
}

export async function deletePayrollRecord(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(PayrollRecordIdSchema, formData, 'delete-payroll-record');
  if (!auth.ok) return auth.result;

  const record = await findPayrollRecord(auth.orgId, auth.data.id);
  if (!record) return Errors.NOT_FOUND();

  const closed = await closedPeriodError(auth.orgId, [payrollIncurredOn(record.period), record.expenseIncurredOn]);
  if (closed) return closed;

  await deletePayrollPosting(auth.orgId, record);

  log.adminAction(auth.userId, 'delete_payroll_record', 'payroll_record', record.id);
  revalidatePayroll();
  return ok(undefined);
}

export async function getPayrollReceiptUrl(_prev: ActionResult, formData: FormData): Promise<ActionResult<{ url: string }>> {
  const auth = await authorize(PayrollRecordIdSchema, formData, 'payroll-receipt-url');
  if (!auth.ok) return auth.result;

  const receipt = await findPayrollReceipt(auth.orgId, auth.data.id);
  if (!receipt) return Errors.NOT_FOUND();
  return ok({ url: await getSignedUrl(DOCUMENTS_BUCKET, receipt.storagePath, RECEIPT_URL_TTL_S) });
}
