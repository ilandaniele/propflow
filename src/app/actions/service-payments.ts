'use server';

import { revalidatePath } from 'next/cache';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { properties, servicePayments } from '@/lib/db/schema';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { CreateServicePaymentSchema, type CreateServicePaymentInput } from '@/lib/schemas/manual-charges';
import { addMonthEntry, type MonthlyData } from '@/lib/finance/service-payment-entry';

async function propertyBelongsToOrg(orgId: string, propertyId: string) {
  const [row] = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, propertyId), eq(properties.orgId, orgId))).limit(1);
  return Boolean(row);
}

async function findService(orgId: string, data: CreateServicePaymentInput) {
  const [row] = await db
    .select({ id: servicePayments.id, monthlyData: servicePayments.monthlyData })
    .from(servicePayments)
    .where(and(
      eq(servicePayments.orgId, orgId),
      eq(servicePayments.propertyId, data.property_id),
      eq(servicePayments.serviceType, data.service_type),
      data.supply_number ? eq(servicePayments.supplyNumber, data.supply_number) : isNull(servicePayments.supplyNumber),
    ))
    .limit(1);
  return row ?? null;
}

export async function createServicePayment(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'create-service-payment');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = CreateServicePaymentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const data = parsed.data;

  const [ownsProperty, service] = await Promise.all([
    propertyBelongsToOrg(ctx.orgId, data.property_id),
    findService(ctx.orgId, data),
  ]);
  if (!ownsProperty) return Errors.NOT_FOUND();

  const merged = addMonthEntry((service?.monthlyData ?? null) as MonthlyData | null, data.period, { amount: data.amount, paidOn: data.paid_on });
  if (merged.status === 'conflict') return Errors.CONFLICT('That month already has an amount for this service');

  const tope = data.tope === undefined ? {} : { tope: data.tope.toFixed(2) };
  try {
    if (service) {
      await db.update(servicePayments)
        .set({ monthlyData: merged.monthlyData, ...tope, updatedAt: new Date() })
        .where(and(eq(servicePayments.id, service.id), eq(servicePayments.orgId, ctx.orgId)));
    } else {
      await db.insert(servicePayments).values({
        orgId: ctx.orgId,
        propertyId: data.property_id,
        serviceType: data.service_type,
        supplyNumber: data.supply_number ?? null,
        monthlyData: merged.monthlyData,
        ...tope,
      });
    }
  } catch (e) {
    log.error('[createServicePayment] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'create_service_payment', 'service_payment', service?.id);
  revalidatePath('/dashboard/finance/utilities');
  return ok(undefined);
}
