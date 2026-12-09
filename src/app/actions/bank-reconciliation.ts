'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, err, ok, type ActionResult } from '@/lib/errors';
import { bankBulkRateLimit, mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { recordPaymentsApproved } from '@/lib/finance/payment-approval-effects';
import { periodClosedError } from '@/lib/period-close/guard';
import { parseStatementFile } from '@/lib/bank/parse-statement';
import {
  autoMatchBankLines,
  createPaymentFromLine,
  importBankLines,
  matchBankLine as saveMatch,
  setBankLineIgnored as saveIgnored,
} from '@/lib/bank/reconciliation';
import {
  CreatePaymentFromBankLineSchema,
  MatchBankLineSchema,
  MAX_STATEMENT_BYTES,
  SetBankLineIgnoredSchema,
} from '@/lib/schemas/bank';

type ImportSummary = { inserted: number; duplicates: number; skipped: number; matched: number; autoMatchSkipped: boolean };

const revalidateReconciliation = () => {
  revalidatePath('/dashboard/payments/reconciliation');
  revalidatePath('/dashboard/payments');
};

type AdminContext =
  | { ctx: Awaited<ReturnType<typeof requireAdmin>>; error?: undefined }
  | { ctx?: undefined; error: ActionResult<never> };

async function adminContext(key: string, bulk = false): Promise<AdminContext> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return { error: Errors.UNAUTHORIZED() }; }
  if (!mutationRateLimit(ctx.userId, key).success) return { error: Errors.RATE_LIMITED() };
  if (bulk && !(await bankBulkRateLimit(ctx.orgId)).success) return { error: Errors.RATE_LIMITED() };
  return { ctx };
}

async function runAutoMatch(ctx: { orgId: string; userId: string }) {
  const { approvedIds, truncated } = await autoMatchBankLines(ctx.orgId, ctx.userId);
  log.info('[bank-reconciliation] auto-match', { orgId: ctx.orgId, userId: ctx.userId, approved: approvedIds.length, truncated });
  await recordPaymentsApproved(ctx.orgId, ctx.userId, approvedIds, 'bank_auto_match');
  return { matched: approvedIds.length, truncated };
}

export async function importBankStatement(
  _prev: ActionResult<ImportSummary> | null,
  formData: FormData,
): Promise<ActionResult<ImportSummary>> {
  const auth = await adminContext('import-bank-statement', true);
  if (auth.error) return auth.error;
  const { ctx } = auth;

  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) return Errors.VALIDATION_ERROR({ fieldErrors: { file: ['Required'] } });
  if (file.size > MAX_STATEMENT_BYTES) return err('FILE_TOO_LARGE', 'Statement file is too large');

  const parsed = await parseStatementFile(new Uint8Array(await file.arrayBuffer()));
  if (parsed.status === 'unreadable') return err('UNREADABLE_FILE', 'Could not read the spreadsheet');
  if (parsed.status === 'no_header') return err('NO_HEADER', 'Could not find date, description and amount columns');
  if (parsed.status === 'too_many_rows') return err('TOO_MANY_ROWS', 'Statement has too many rows');

  const result = await importBankLines(ctx.orgId, ctx.userId, file.name, parsed.lines);
  const { matched, truncated } = await runAutoMatch(ctx);
  log.adminAction(ctx.userId, 'import_bank_statement', 'bank_import', result.importId);
  revalidateReconciliation();
  return ok({ inserted: result.inserted, duplicates: result.duplicates, skipped: parsed.skipped, matched, autoMatchSkipped: truncated });
}

export async function autoMatchBankStatement(_prev: ActionResult<{ matched: number }> | null): Promise<ActionResult<{ matched: number }>> {
  const auth = await adminContext('auto-match-bank-lines', true);
  if (auth.error) return auth.error;
  const { ctx } = auth;

  const { matched, truncated } = await runAutoMatch(ctx);
  log.adminAction(ctx.userId, 'auto_match_bank_lines', 'bank_line');
  revalidateReconciliation();
  if (truncated) return err('AUTO_MATCH_TOO_LARGE', 'Too many open lines or payments to match safely. Reconcile some by hand first.');
  return ok({ matched });
}

export async function matchBankLine(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const auth = await adminContext('match-bank-line');
  if (auth.error) return auth.error;
  const { ctx } = auth;

  const parsed = MatchBankLineSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const result = await saveMatch(ctx.orgId, ctx.userId, parsed.data.line_id, parsed.data.payment_id);
  if (result.status === 'not_found') return Errors.NOT_FOUND();
  if (result.status === 'conflict') return Errors.CONFLICT('Line or payment is already reconciled');
  if (result.status === 'rejected') return err('PAYMENT_REJECTED', 'A rejected payment cannot be reconciled with a bank line');
  if (result.status === 'period_closed') return periodClosedError(result.period);

  log.adminAction(ctx.userId, 'match_bank_line', 'bank_line', parsed.data.line_id);
  await recordPaymentsApproved(ctx.orgId, ctx.userId, result.approvedIds, 'bank_manual_match');
  revalidateReconciliation();
  return ok(undefined);
}

export async function createPaymentFromBankLine(
  _prev: ActionResult<{ paymentId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ paymentId: string }>> {
  const auth = await adminContext('create-payment-from-bank-line');
  if (auth.error) return auth.error;
  const { ctx } = auth;

  const parsed = CreatePaymentFromBankLineSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const result = await createPaymentFromLine(ctx.orgId, ctx.userId, parsed.data.line_id, parsed.data.contract_id);
  if (result.status === 'not_found') return Errors.NOT_FOUND();
  if (result.status === 'conflict') return Errors.CONFLICT('Line is already reconciled');
  if (result.status === 'period_closed') return periodClosedError(result.period);

  log.adminAction(ctx.userId, 'create_payment_from_bank_line', 'payment', result.paymentId);
  log.paymentApproved(ctx.userId, result.paymentId, ctx.orgId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'payment_created', resourceType: 'payment', resourceId: result.paymentId });
  revalidateReconciliation();
  return ok({ paymentId: result.paymentId });
}

export async function setBankLineIgnored(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const auth = await adminContext('ignore-bank-line');
  if (auth.error) return auth.error;
  const { ctx } = auth;

  const parsed = SetBankLineIgnoredSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  if (!(await saveIgnored(ctx.orgId, ctx.userId, parsed.data.line_id, parsed.data.ignored))) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, parsed.data.ignored ? 'ignore_bank_line' : 'unignore_bank_line', 'bank_line', parsed.data.line_id);
  revalidateReconciliation();
  return ok(undefined);
}
