'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, err, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { closedPeriodError } from '@/lib/period-close/guard';
import { tenantBelongsToOrg, unitBelongsToOrg } from '@/lib/unit-beds/queries';
import { findActiveContract, loadTransferableCharges, setTenantDeveloperFlag } from '@/lib/unit-transfers/queries';
import { SetDeveloperSchema, TransferUnitSchema } from '@/lib/unit-transfers/schemas';
import { executeUnitTransfer } from '@/lib/unit-transfers/transfer';

const DELIVERIES_PATH = '/dashboard/units/deliveries';

export async function transferUnit(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'transfer-unit').success) return Errors.RATE_LIMITED();

  const parsed = TransferUnitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const { unit_id: unitId, delivery_date: deliveryDate, tenant_id: toTenantId, full_name: fullName, email, phone } = parsed.data;
  const { orgId } = ctx;

  if (!(await unitBelongsToOrg(orgId, unitId))) return Errors.NOT_FOUND();
  if (toTenantId && !(await tenantBelongsToOrg(orgId, toTenantId))) return Errors.NOT_FOUND();

  const contract = await findActiveContract(orgId, unitId);
  if (!contract) return err('NO_ACTIVE_CONTRACT', 'The unit has no active contract to transfer');
  if (toTenantId === contract.tenantId) return err('SAME_PARTY', 'The new party already holds the unit');
  if (deliveryDate <= contract.startDate) return err('DELIVERY_BEFORE_START', 'Delivery date must be after the contract start');

  const firstPeriod = `${deliveryDate.slice(0, 7)}-01`;
  const affected = await loadTransferableCharges(orgId, contract.id, firstPeriod);
  const closed = await closedPeriodError(orgId, [deliveryDate, ...affected.map((charge) => charge.period)]);
  if (closed) return closed;

  let transfer;
  try {
    transfer = await executeUnitTransfer({
      orgId,
      actorId: ctx.userId,
      unitId,
      deliveryDate,
      contract,
      toTenantId,
      newParty: fullName ? { fullName, email, phone } : undefined,
      charges: affected,
    });
  } catch (error) {
    log.error('transfer_unit_failed', { unitId, error: error instanceof Error ? error.message : String(error) });
    return Errors.CONFLICT('The unit could not be transferred');
  }

  log.adminAction(ctx.userId, 'transfer_unit', 'unit', unitId);
  await recordActivity({ orgId, actorId: ctx.userId, action: 'unit_transferred', resourceType: 'unit', resourceId: unitId, summary: deliveryDate });
  revalidatePath(`/dashboard/units/${unitId}`);
  revalidatePath(DELIVERIES_PATH);
  revalidatePath(`/dashboard/tenants/${contract.tenantId}`);
  revalidatePath(`/dashboard/tenants/${transfer.toTenantId}`);
  return ok(undefined);
}

export async function setTenantDeveloper(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'set-tenant-developer').success) return Errors.RATE_LIMITED();

  const parsed = SetDeveloperSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  if (!(await setTenantDeveloperFlag(ctx.orgId, parsed.data.tenant_id, parsed.data.is_developer))) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, 'set_tenant_developer', 'tenant', parsed.data.tenant_id);
  revalidatePath(DELIVERIES_PATH);
  return ok(undefined);
}
