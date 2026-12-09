'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok, err } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { closedPeriodError } from '@/lib/period-close/guard';
import type { ActionResult } from '@/lib/errors';
import { CommonChargeSchema, type CommonChargeInput } from '@/lib/schemas/common-charge';
import { monthBounds } from '@/lib/finance/month';
import { createCommonCharge, planCommonCharge, type CommonChargeRequest, type CommonChargePreviewRow } from '@/lib/finance/common-charge';

export type CommonChargePreview = { rows: CommonChargePreviewRow[]; payrollCents: number; payrollAmount: string; totalAmount: string; billedAmount: string; unbilledAmount: string };
export type PreviewCommonChargeResult = ActionResult<CommonChargePreview>;
export type ConfirmCommonChargeResult = ActionResult<{ created: number; billedAmount: string }>;

type Authorized = { ok: true; userId: string; request: CommonChargeRequest } | { ok: false; result: ActionResult<never> };
type SplitFailure = { status: 'no_units' | 'invalid_total' | 'payroll_currency' } | { status: 'missing_area'; unitLabels: string[] };

async function authorize(input: CommonChargeInput, action: string): Promise<Authorized> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return { ok: false, result: Errors.UNAUTHORIZED() }; }

  if (!mutationRateLimit(ctx.userId, action).success) return { ok: false, result: Errors.RATE_LIMITED() };

  const parsed = CommonChargeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, result: Errors.VALIDATION_ERROR(parsed.error.flatten()) };

  const { property_id, description, total_amount, method, month, due_date, include_payroll, expected_payroll_cents } = parsed.data;
  return {
    ok: true,
    userId: ctx.userId,
    request: { orgId: ctx.orgId, propertyId: property_id, description, totalAmount: total_amount, method, month, dueDate: due_date, includePayroll: include_payroll, expectedPayrollCents: expected_payroll_cents },
  };
}

function splitError(failure: SplitFailure): ActionResult<never> {
  if (failure.status === 'missing_area') return err('MISSING_AREA', 'Some units have no area', { unitLabels: failure.unitLabels });
  if (failure.status === 'no_units') return err('NO_UNITS', 'The property has no units');
  if (failure.status === 'payroll_currency') return err('PAYROLL_CURRENCY', 'Payroll in other currencies cannot be prorated');
  return err('INVALID_TOTAL', 'Invalid total');
}

export async function previewCommonCharge(input: CommonChargeInput): Promise<PreviewCommonChargeResult> {
  const auth = await authorize(input, 'preview-common-charge');
  if (!auth.ok) return auth.result;

  try {
    const plan = await planCommonCharge(auth.request);
    if (plan.status !== 'ok') return splitError(plan);
    return ok({ rows: plan.rows, payrollCents: plan.payrollCents, payrollAmount: plan.payrollAmount, totalAmount: plan.totalAmount, billedAmount: plan.billedAmount, unbilledAmount: plan.unbilledAmount });
  } catch (e) {
    log.error('[previewCommonCharge] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
}

export async function confirmCommonCharge(input: CommonChargeInput): Promise<ConfirmCommonChargeResult> {
  const auth = await authorize(input, 'confirm-common-charge');
  if (!auth.ok) return auth.result;
  if (auth.request.includePayroll && auth.request.expectedPayrollCents === undefined) {
    return Errors.VALIDATION_ERROR({ formErrors: [], fieldErrors: { expected_payroll_cents: ['Required when including payroll'] } });
  }

  const { orgId, month, dueDate } = auth.request;
  const closed = await closedPeriodError(orgId, [monthBounds(month).start, dueDate]);
  if (closed) return closed;

  let outcome;
  try {
    outcome = await createCommonCharge(auth.request, auth.userId);
  } catch (e) {
    log.error('[confirmCommonCharge] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  if (outcome.status === 'duplicate') return err('DUPLICATE', 'A common charge with this description already exists for that month');
  if (outcome.status === 'payroll_duplicate') return err('PAYROLL_DUPLICATE', 'The payroll of that month was already billed in another common charge');
  if (outcome.status === 'payroll_changed') return err('PAYROLL_CHANGED', 'The payroll changed since the preview');
  if (outcome.status === 'nothing_to_bill') return err('NOTHING_TO_BILL', 'No unit has an active contract that month');
  if (outcome.status !== 'done') return splitError(outcome);

  log.adminAction(auth.userId, 'create_common_charge', 'common_charge');
  await recordActivity({ orgId: auth.request.orgId, actorId: auth.userId, action: 'charge_created', resourceType: 'common_charge', summary: `${auth.request.description} · ${outcome.billedAmount}` });
  revalidatePath('/dashboard/additional-charges');
  revalidatePath('/dashboard/payments');
  return ok({ created: outcome.created, billedAmount: outcome.billedAmount });
}
