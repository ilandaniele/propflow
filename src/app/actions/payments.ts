'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { contracts, tenants, payments, charges } from '@/lib/db/schema';
import { eq, and, ne } from 'drizzle-orm';
import { requireAdmin, requireTenant } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { uploadFile, deleteImage } from '@/lib/storage';
import {
  PAYMENT_PROOF_BUCKET,
  PAYMENT_PROOF_MAX_BYTES,
  buildPaymentProofPath,
  validatePaymentProof,
  type PaymentProofError,
} from '@/lib/finance/payment-proof';
import { Errors, ok } from '@/lib/errors';
import { RecordPaymentSchema, ApprovePaymentSchema, ApprovePaymentsSchema, CreateChargeSchema } from '@/lib/schemas/payment';
import { log } from '@/lib/log';
import { scheduleReceiptNotice, scheduleReceiptNotices } from '@/lib/receipts/receipt-notice';
import { approvePaymentsByIds, findOrgPaymentsByIds } from '@/lib/finance/payment-approval';
import type { ActionResult } from '@/lib/errors';
import { closedPeriodError } from '@/lib/period-close/guard';
import { recordActivity } from '@/lib/activity/record';

export async function recordPayment(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireTenant(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'record-payment');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = RecordPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // The contract must belong to the session tenant, inside the session org
  const contractRows = await db
    .select({ id: contracts.id, tenantId: contracts.tenantId })
    .from(contracts)
    .innerJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, ctx.orgId)))
    .where(and(
      eq(contracts.id, parsed.data.contract_id),
      eq(contracts.orgId, ctx.orgId),
      eq(tenants.profileId, ctx.userId),
    ))
    .limit(1);

  if (!contractRows[0]) return Errors.NOT_FOUND();
  const contract = contractRows[0];

  const closed = await closedPeriodError(ctx.orgId, [parsed.data.paid_at]);
  if (closed) return closed;

  const stored = await storePaymentProof(formData, ctx.orgId, contract.id, 'recordPayment');
  if ('error' in stored) return stored.error;
  const receiptPath = stored.receiptPath;

  let paymentId: string;
  try {
    const [created] = await db.insert(payments).values({
      orgId: ctx.orgId,
      contractId: contract.id,
      tenantId: contract.tenantId,
      amount: String(parsed.data.amount),
      paidAt: parsed.data.paid_at,
      method: parsed.data.method,
      reference: parsed.data.reference || null,
      periodMonth: parsed.data.period_month || null,
      receiptUrl: receiptPath,
      status: 'pending',
    }).returning({ id: payments.id });
    paymentId = created.id;
  } catch (e) {
    log.error('[recordPayment] db error', { code: e instanceof Error ? e.message : String(e) });
    if (receiptPath) await deleteImage(PAYMENT_PROOF_BUCKET, receiptPath).catch(() => undefined);
    return Errors.INTERNAL();
  }

  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_created', resourceType: 'payment', resourceId: paymentId, summary: String(parsed.data.amount) });
  revalidatePath('/dashboard/payments');
  revalidatePath('/portal/payments');
  return ok(undefined);
}

function proofError(error: PaymentProofError): ActionResult {
  return Errors.VALIDATION_ERROR({ formErrors: [], fieldErrors: { proof: [error] } });
}

async function storePaymentProof(
  formData: FormData,
  orgId: string,
  contractId: string,
  actionName: string,
): Promise<{ receiptPath: string | null } | { error: ActionResult }> {
  const proof = formData.get('proof');
  if (!(proof instanceof File) || proof.size === 0) return { receiptPath: null };
  if (proof.size > PAYMENT_PROOF_MAX_BYTES) return { error: proofError('too_large') };
  const buffer = Buffer.from(await proof.arrayBuffer());
  const check = validatePaymentProof(buffer, proof.type);
  if (!check.ok) return { error: proofError(check.error) };

  const receiptPath = buildPaymentProofPath(orgId, contractId, check.mime);
  try {
    await uploadFile(PAYMENT_PROOF_BUCKET, receiptPath, buffer, check.mime);
  } catch (e) {
    log.error(`[${actionName}] storage error`, { code: e instanceof Error ? e.message : String(e) });
    return { error: Errors.INTERNAL() };
  }
  return { receiptPath };
}

export async function approvePayment(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch {
    return Errors.FORBIDDEN();
  }

  const parsed = ApprovePaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // Verify payment belongs to this org
  const paymentRows = await db
    .select({ id: payments.id, status: payments.status, paidAt: payments.paidAt })
    .from(payments)
    .where(and(eq(payments.id, parsed.data.payment_id), eq(payments.orgId, ctx.orgId)))
    .limit(1);

  if (!paymentRows[0]) return Errors.NOT_FOUND();
  if (paymentRows[0].status === 'approved') return Errors.CONFLICT('Payment is already approved');

  const closed = await closedPeriodError(ctx.orgId, [paymentRows[0].paidAt]);
  if (closed) return closed;

  let approved;
  try {
    approved = await db
      .update(payments)
      .set({
        status: 'approved',
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(payments.id, parsed.data.payment_id), eq(payments.orgId, ctx.orgId), ne(payments.status, 'approved')))
      .returning({ id: payments.id });
  } catch (e) {
    log.error('[approvePayment] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
  if (approved.length === 0) return Errors.CONFLICT('Payment is already approved');

  log.paymentApproved(ctx.userId, parsed.data.payment_id, ctx.orgId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_approved', resourceType: 'payment', resourceId: parsed.data.payment_id });
  await scheduleReceiptNotice(ctx.orgId, parsed.data.payment_id);
  revalidatePath('/dashboard/payments');
  return ok(undefined);
}

export async function createPayment(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'create-payment');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = RecordPaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // Verify contract belongs to this org
  const contractRows = await db
    .select({ id: contracts.id, tenantId: contracts.tenantId })
    .from(contracts)
    .where(and(eq(contracts.id, parsed.data.contract_id), eq(contracts.orgId, ctx.orgId)))
    .limit(1);

  if (!contractRows[0]) return Errors.NOT_FOUND();
  const contract = contractRows[0];

  const closed = await closedPeriodError(ctx.orgId, [parsed.data.paid_at]);
  if (closed) return closed;

  const stored = await storePaymentProof(formData, ctx.orgId, contract.id, 'createPayment');
  if ('error' in stored) return stored.error;
  const receiptPath = stored.receiptPath;

  let paymentId: string;
  try {
    const [created] = await db.insert(payments).values({
      orgId: ctx.orgId,
      contractId: contract.id,
      tenantId: contract.tenantId,
      amount: String(parsed.data.amount),
      paidAt: parsed.data.paid_at,
      method: parsed.data.method,
      reference: parsed.data.reference || null,
      periodMonth: parsed.data.period_month || null,
      receiptUrl: receiptPath,
      status: 'approved',
      approvedBy: ctx.userId,
      approvedAt: new Date(),
    }).returning({ id: payments.id });
    paymentId = created.id;
  } catch (e) {
    log.error('[createPayment] db error', { code: e instanceof Error ? e.message : String(e) });
    if (receiptPath) await deleteImage(PAYMENT_PROOF_BUCKET, receiptPath).catch(() => undefined);
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'create_payment', 'payment', paymentId);
  log.paymentApproved(ctx.userId, paymentId, ctx.orgId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_created', resourceType: 'payment', resourceId: paymentId, summary: String(parsed.data.amount) });
  await scheduleReceiptNotice(ctx.orgId, paymentId);
  revalidatePath('/dashboard/payments');
  revalidatePath('/portal/payments');
  return ok(undefined);
}

export async function approvePayments(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.FORBIDDEN(); }

  const rl = mutationRateLimit(ctx.userId, 'approve-payments');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = ApprovePaymentsSchema.safeParse({ payment_ids: formData.getAll('payment_ids') });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // Ids from other orgs are not returned here, so they are never touched below
  const found = await findOrgPaymentsByIds(ctx.orgId, [...new Set(parsed.data.payment_ids)]);
  if (found.length === 0) return Errors.NOT_FOUND();

  const closed = await closedPeriodError(ctx.orgId, found.map((p) => p.paidAt));
  if (closed) return closed;

  let approvedIds: string[];
  try {
    approvedIds = await approvePaymentsByIds(ctx.orgId, found.map((p) => p.id), ctx.userId);
  } catch (e) {
    log.error('[approvePayments] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
  if (approvedIds.length === 0) return Errors.CONFLICT('Payments are already approved');

  for (const id of approvedIds) log.paymentApproved(ctx.userId, id, ctx.orgId);
  await recordActivity(approvedIds.map((id) => ({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_approved' as const, resourceType: 'payment', resourceId: id })));
  await scheduleReceiptNotices(ctx.orgId, approvedIds);
  revalidatePath('/dashboard/payments');
  return ok(undefined);
}

export async function createCharge(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const parsed = CreateChargeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // Verify contract belongs to this org
  const contractRows = await db
    .select({ id: contracts.id, tenantId: contracts.tenantId })
    .from(contracts)
    .where(and(eq(contracts.id, parsed.data.contract_id), eq(contracts.orgId, ctx.orgId)))
    .limit(1);

  if (!contractRows[0]) return Errors.NOT_FOUND();

  const closed = await closedPeriodError(ctx.orgId, [parsed.data.period, parsed.data.due_date]);
  if (closed) return closed;

  // B5: Always derive tenant_id from the fetched contract server-side.
  let chargeId: string;
  try {
    const [created] = await db.insert(charges).values({
      orgId: ctx.orgId,
      contractId: parsed.data.contract_id,
      tenantId: contractRows[0].tenantId,
      amount: String(parsed.data.amount),
      description: parsed.data.description,
      period: parsed.data.period || null,
      dueDate: parsed.data.due_date || null,
    }).returning({ id: charges.id });
    chargeId = created.id;
  } catch (e) {
    log.error('[createCharge] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'create_charge', 'charge', chargeId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'charge_created', resourceType: 'charge', resourceId: chargeId, summary: `${parsed.data.description} · ${parsed.data.amount}` });
  revalidatePath('/dashboard/payments');
  return ok(undefined);
}
