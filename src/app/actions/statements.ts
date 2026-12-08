'use server';

import { and, eq, inArray } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { db } from '@/lib/db';
import { asBatch, chunk } from '@/lib/db/batch';
import { accountStatements } from '@/lib/db/schema';
import { limaToday } from '@/lib/document-expirations/status';
import { GenerateStatementsSchema, StatementPdfSchema, UpdateStatementStatusSchema } from '@/lib/schemas/statement';
import { generateStatements } from '@/lib/finance/generate-statements';
import { loadStatementPdfData, type StatementPdfData } from '@/lib/finance/statement-pdf-data';

export type GenerateStatementsResult = ActionResult<{ created: number; skipped: number }>;
export type UpdateStatementStatusResult = ActionResult<{ updated: number }>;

// D1 binds at most 100 params per statement; each update binds 4 besides the ids.
const STATUS_UPDATE_CHUNK = 50;

export async function generateMonthlyStatements(
  _prev: GenerateStatementsResult | null,
  formData: FormData,
): Promise<GenerateStatementsResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'generate-statements');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = GenerateStatementsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const result = await generateStatements({
      orgId: ctx.orgId,
      month: parsed.data.month,
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: parsed.data.due_date,
    });
    log.adminAction(ctx.userId, 'generate_account_statements', 'account_statement');
    await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'statements_generated', resourceType: 'account_statement', summary: `${parsed.data.month} · ${result.created}` });
    revalidatePath('/dashboard/account-statements');
    return ok(result);
  } catch (e) {
    log.error('[generateMonthlyStatements] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
}

export async function updateStatementStatus(
  _prev: UpdateStatementStatusResult | null,
  formData: FormData,
): Promise<UpdateStatementStatusResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'update-statement-status');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = UpdateStatementStatusSchema.safeParse({ ids: formData.getAll('ids'), status: formData.get('status') });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const { ids, status } = parsed.data;
  const values = { sendStatus: status, sendDate: status === 'sent' ? limaToday() : null, updatedAt: new Date() };
  try {
    const batch = asBatch(chunk(ids, STATUS_UPDATE_CHUNK).map((part) =>
      db.update(accountStatements).set(values)
        .where(and(eq(accountStatements.orgId, ctx.orgId), inArray(accountStatements.id, part)))
        .returning({ id: accountStatements.id })));
    const results = batch ? await db.batch(batch) : [];
    const updatedIds = results.flatMap((rows) => (rows as { id: string }[]).map((row) => row.id));
    const updated = updatedIds.length;
    log.adminAction(ctx.userId, 'update_account_statement_status', 'account_statement');
    const action = status === 'sent' ? 'statement_sent' : 'statement_status_changed';
    await recordActivity(updatedIds.map((id) => ({ orgId: ctx.orgId, actorId: ctx.userId, action, resourceType: 'account_statement', resourceId: id, summary: status })));
    revalidatePath('/dashboard/account-statements');
    return ok({ updated });
  } catch (e) {
    log.error('[updateStatementStatus] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
}

export async function getStatementPdfData(statementId: string): Promise<ActionResult<StatementPdfData>> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'statement-pdf');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = StatementPdfSchema.safeParse({ statement_id: statementId });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const data = await loadStatementPdfData(ctx.orgId, parsed.data.statement_id, limaToday());
  return data ? ok(data) : Errors.NOT_FOUND();
}
