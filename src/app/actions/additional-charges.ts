'use server';

import { revalidatePath } from 'next/cache';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { additionalCharges, chargeConcepts, charges, contracts } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { closedPeriodError } from '@/lib/period-close/guard';
import { CreateAdditionalChargeSchema } from '@/lib/schemas/manual-charges';
import { buildAdditionalChargeRows } from '@/lib/finance/additional-charge-rows';
import { monthBounds } from '@/lib/finance/month';

async function findOrgContract(orgId: string, contractId: string) {
  const [row] = await db.select({ tenantId: contracts.tenantId }).from(contracts)
    .where(and(eq(contracts.id, contractId), eq(contracts.orgId, orgId))).limit(1);
  return row ?? null;
}

async function findOrgConcept(orgId: string, conceptId: string | undefined) {
  if (!conceptId) return null;
  const [row] = await db.select({ description: chargeConcepts.description }).from(chargeConcepts)
    .where(and(eq(chargeConcepts.id, conceptId), eq(chargeConcepts.orgId, orgId))).limit(1);
  return row ?? null;
}

export async function createAdditionalCharge(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'create-additional-charge');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = CreateAdditionalChargeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const data = parsed.data;

  const [contract, concept] = await Promise.all([
    findOrgContract(ctx.orgId, data.contract_id),
    findOrgConcept(ctx.orgId, data.concept_id),
  ]);
  if (!contract || (data.concept_id && !concept)) return Errors.NOT_FOUND();

  const closed = await closedPeriodError(ctx.orgId, [monthBounds(data.period).start, data.due_date]);
  if (closed) return closed;

  const rows = buildAdditionalChargeRows({
    orgId: ctx.orgId,
    contractId: data.contract_id,
    tenantId: contract.tenantId,
    conceptId: data.concept_id ?? null,
    description: data.description ?? concept?.description ?? '',
    amount: data.amount,
    period: data.period,
    dueDate: data.due_date,
  });

  try {
    await db.batch([
      db.insert(additionalCharges).values(rows.additionalCharge),
      db.insert(charges).values(rows.charge),
    ]);
  } catch (e) {
    log.error('[createAdditionalCharge] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'create_additional_charge', 'additional_charge');
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'charge_created', resourceType: 'additional_charge', summary: `${rows.charge.description} · ${data.amount}` });
  revalidatePath('/dashboard/additional-charges');
  revalidatePath('/dashboard/account-statements');
  revalidatePath('/dashboard/payments');
  return ok(undefined);
}
