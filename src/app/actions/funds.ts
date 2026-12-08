'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { funds, properties } from '@/lib/db/schema';
import { requireStaff } from '@/lib/auth/guards';
import { Errors, err, ok, type ActionResult } from '@/lib/errors';
import { isUniqueViolation } from '@/lib/db/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { closedPeriodError } from '@/lib/period-close/guard';
import { percentToBp } from '@/lib/funds/fund-math';
import { findFund, fundIsInUse } from '@/lib/funds/queries';
import { billContribution, feeMonths, levyFee, type BillingOutcome } from '@/lib/funds/billing';
import { BillContributionSchema, CreateFundSchema, FundIdSchema, LevyFeeSchema, UpdateFundSchema } from '@/lib/schemas/fund';

export type FundBillingResult = ActionResult<{ created: number; billedAmount: string; unbilledAmount: string }>;

const FUNDS_PATH = '/dashboard/finance/funds';

type Authorized<T> = { ok: true; userId: string; orgId: string; data: T } | { ok: false; result: ActionResult<never> };

async function authorize<S extends z.ZodTypeAny>(schema: S, formData: FormData, action: string): Promise<Authorized<z.infer<S>>> {
  let ctx;
  try { ctx = await requireStaff('finance', 'write'); } catch { return { ok: false, result: Errors.UNAUTHORIZED() }; }

  if (!mutationRateLimit(ctx.userId, action).success) return { ok: false, result: Errors.RATE_LIMITED() };

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, result: Errors.VALIDATION_ERROR(parsed.error.flatten()) };
  return { ok: true, userId: ctx.userId, orgId: ctx.orgId, data: parsed.data };
}

const duplicateName = () => Errors.CONFLICT('A fund with this name already exists for that property');

export async function createFund(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(CreateFundSchema, formData, 'create-fund');
  if (!auth.ok) return auth.result;
  const { property_id, name, kind, rule, percent } = auth.data;

  const [property] = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, property_id), eq(properties.orgId, auth.orgId))).limit(1);
  if (!property) return Errors.NOT_FOUND();

  try {
    await db.insert(funds).values({
      orgId: auth.orgId,
      propertyId: property_id,
      name,
      kind,
      rule,
      percentBp: percent === undefined ? null : percentToBp(percent),
      createdBy: auth.userId,
    });
  } catch (e) {
    if (isUniqueViolation(e)) return duplicateName();
    log.error('[createFund] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(auth.userId, 'create_fund', 'fund');
  revalidatePath(FUNDS_PATH);
  return ok(undefined);
}

export async function updateFund(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(UpdateFundSchema, formData, 'update-fund');
  if (!auth.ok) return auth.result;
  const { id, name, kind, percent } = auth.data;

  const fund = await findFund(auth.orgId, id);
  if (!fund) return Errors.NOT_FOUND();
  if ((fund.rule === 'percent') !== (percent !== undefined)) {
    return Errors.VALIDATION_ERROR({ formErrors: [], fieldErrors: { percent: ['Percent is required for percent funds only'] } });
  }

  try {
    await db.update(funds)
      .set({ name, kind, percentBp: percent === undefined ? null : percentToBp(percent), updatedAt: new Date() })
      .where(and(eq(funds.id, id), eq(funds.orgId, auth.orgId)));
  } catch (e) {
    if (isUniqueViolation(e)) return duplicateName();
    log.error('[updateFund] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(auth.userId, 'update_fund', 'fund');
  revalidatePath(FUNDS_PATH);
  return ok(undefined);
}

export async function deleteFund(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const auth = await authorize(FundIdSchema, formData, 'delete-fund');
  if (!auth.ok) return auth.result;

  const fund = await findFund(auth.orgId, auth.data.id);
  if (!fund) return Errors.NOT_FOUND();
  if (await fundIsInUse(auth.orgId, fund.id)) return err('IN_USE', 'The fund has billings or expenses');

  try {
    await db.delete(funds).where(and(eq(funds.id, fund.id), eq(funds.orgId, auth.orgId)));
  } catch (e) {
    log.error('[deleteFund] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(auth.userId, 'delete_fund', 'fund');
  revalidatePath(FUNDS_PATH);
  return ok(undefined);
}

function billingResult(outcome: BillingOutcome, userId: string, action: string): FundBillingResult {
  switch (outcome.status) {
    case 'done':
      log.adminAction(userId, action, 'fund_billing');
      revalidatePath(FUNDS_PATH);
      revalidatePath('/dashboard/payments');
      return ok({ created: outcome.created, billedAmount: outcome.billedAmount, unbilledAmount: outcome.unbilledAmount });
    case 'duplicate': return err('DUPLICATE', 'This fund was already billed for that period');
    case 'nothing_to_bill': return err('NOTHING_TO_BILL', 'There is nothing to bill');
    case 'missing_area': return err('MISSING_AREA', 'Some units have no area', { unitLabels: outcome.unitLabels });
    case 'no_units': return err('NO_UNITS', 'The property has no units');
    case 'invalid_total': return err('INVALID_TOTAL', 'Invalid total');
  }
}

async function runBilling(name: string, run: () => Promise<BillingOutcome>): Promise<BillingOutcome | null> {
  try {
    return await run();
  } catch (e) {
    if (isUniqueViolation(e)) return { status: 'duplicate' };
    log.error(`[${name}] db error`, { code: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export async function billFundContribution(_prev: FundBillingResult, formData: FormData): Promise<FundBillingResult> {
  const auth = await authorize(BillContributionSchema, formData, 'bill-fund-contribution');
  if (!auth.ok) return auth.result;
  const { fund_id, month, due_date } = auth.data;

  const fund = await findFund(auth.orgId, fund_id);
  if (!fund) return Errors.NOT_FOUND();
  if (fund.rule !== 'percent') return err('WRONG_RULE', 'This fund is not billed as a percentage');

  const closed = await closedPeriodError(auth.orgId, [`${month}-01`, due_date]);
  if (closed) return closed;

  const outcome = await runBilling('billFundContribution', () => billContribution(fund, auth.orgId, { month, dueDate: due_date, createdBy: auth.userId }));
  return outcome ? billingResult(outcome, auth.userId, 'bill_fund_contribution') : Errors.INTERNAL();
}

export async function levyFundFee(_prev: FundBillingResult, formData: FormData): Promise<FundBillingResult> {
  const auth = await authorize(LevyFeeSchema, formData, 'levy-fund-fee');
  if (!auth.ok) return auth.result;
  const { fund_id, description, total_amount, installments, start_month, due_day, method } = auth.data;

  const fund = await findFund(auth.orgId, fund_id);
  if (!fund) return Errors.NOT_FOUND();
  if (fund.rule !== 'installments') return err('WRONG_RULE', 'This fund is not billed in installments');

  const closed = await closedPeriodError(auth.orgId, feeMonths(start_month, installments).map((month) => `${month}-01`));
  if (closed) return closed;

  const outcome = await runBilling('levyFundFee', () => levyFee(fund, auth.orgId, {
    description, totalAmount: total_amount, installments, startMonth: start_month, dueDay: due_day, method, createdBy: auth.userId,
  }));
  return outcome ? billingResult(outcome, auth.userId, 'levy_fund_fee') : Errors.INTERNAL();
}
