'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, err, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { closedPeriodError } from '@/lib/period-close/guard';
import { unitBelongsToOrg } from '@/lib/unit-beds/queries';
import { bumpDueDate, planChargeTransfer, previousDay } from '@/lib/unit-transfers/proration';
import {
  MAX_SETTLEMENT_CHARGES,
  MAX_TRANSFER_CHARGES,
  chargeIdsWithLiveIntent,
  findTenantInOrg,
  listActiveContractHolders,
  loadSettlementInputs,
  loadTransferableCharges,
  setTenantDeveloperFlag,
} from '@/lib/unit-transfers/queries';
import { SetDeveloperSchema, TransferUnitSchema } from '@/lib/unit-transfers/schemas';
import { chargesCoveredByPayments, limaToday } from '@/lib/unit-transfers/settlement';
import { executeUnitTransfer, isTransferConflict } from '@/lib/unit-transfers/transfer';

const DELIVERIES_PATH = '/dashboard/units/deliveries';
const ACTIVITY_NAME_MAX = 60;

export async function transferUnit(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'transfer-unit').success) return Errors.RATE_LIMITED();

  const parsed = TransferUnitSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const { unit_id: unitId, contract_id: contractId, delivery_date: deliveryDate, tenant_id: toTenantId, full_name: fullName, email, phone } = parsed.data;
  const { orgId } = ctx;

  if (!(await unitBelongsToOrg(orgId, unitId))) return Errors.NOT_FOUND();
  const toTenant = toTenantId ? await findTenantInOrg(orgId, toTenantId) : undefined;
  if (toTenantId && !toTenant) return Errors.NOT_FOUND();

  const holders = await listActiveContractHolders(orgId, unitId, contractId);
  if (holders.length === 0) return err('NO_ACTIVE_CONTRACT', 'The unit has no active contract to transfer');
  if (holders.length > 1) return err('MULTIPLE_ACTIVE_CONTRACTS', 'The unit has several active contracts; pick the one to transfer');
  const contract = holders[0];
  if (!contract.isDeveloper) return err('NOT_DEVELOPER', 'Only a contract held by a party flagged as developer can be transferred');
  if (toTenantId === contract.tenantId) return err('SAME_PARTY', 'The new party already holds the unit');
  if (deliveryDate > limaToday(new Date())) return err('DELIVERY_IN_FUTURE', 'Delivery date cannot be in the future');
  if (deliveryDate <= contract.startDate) return err('DELIVERY_BEFORE_START', 'Delivery date must be after the contract start');
  if (contract.endDate && deliveryDate > contract.endDate) return err('DELIVERY_AFTER_END', 'Delivery date is after the contract end');

  const affected = await loadTransferableCharges(orgId, contract.id, deliveryDate.slice(0, 7));
  if (affected.length > MAX_TRANSFER_CHARGES) return err('TOO_MANY_CHARGES', `The contract has more than ${MAX_TRANSFER_CHARGES} charges to transfer`);

  // Only charges the plan splits or moves change hands; the rest stay and do not count below.
  const plan = planChargeTransfer(affected, deliveryDate, contract.startDate);
  const touchedIds = new Set([...plan.split.map((split) => split.id), ...plan.move]);
  const touched = affected.filter((charge) => touchedIds.has(charge.id));

  const closed = await closedPeriodError(orgId, [
    deliveryDate,
    previousDay(deliveryDate),
    ...touched.flatMap((charge) => [charge.period, charge.dueDate, bumpDueDate(charge.dueDate, deliveryDate)]),
  ]);
  if (closed) return closed;

  if ((await chargeIdsWithLiveIntent(orgId, contract.id, touchedIds)).length > 0) {
    return err('TRANSFER_HAS_PAYMENT_INTENTS', 'A charge to transfer has an open or completed online payment');
  }
  const settlement = await loadSettlementInputs(orgId, contract.id);
  if (settlement.charges.length > MAX_SETTLEMENT_CHARGES) return err('TOO_MANY_CHARGES', 'The contract has too many charges to check its payments');
  if (chargesCoveredByPayments(settlement.charges, touchedIds, settlement.approvedTotal).length > 0) {
    return err('TRANSFER_HAS_PAYMENTS', 'Approved payments already cover a charge to transfer');
  }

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
      approvedPaymentCount: settlement.approvedCount,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error('transfer_unit_failed', { unitId, error: message });
    if (isTransferConflict(error)) return Errors.CONFLICT('The unit changed while it was being transferred; review it and try again');
    return err('TRANSFER_FAILED', 'The unit could not be transferred');
  }

  const toName = (toTenant?.fullName ?? fullName ?? '').slice(0, ACTIVITY_NAME_MAX);
  log.adminAction(ctx.userId, 'transfer_unit', 'unit', unitId);
  await recordActivity({
    orgId,
    actorId: ctx.userId,
    action: 'unit_transferred',
    resourceType: 'unit',
    resourceId: unitId,
    summary: `${deliveryDate}: ${contract.tenantName.slice(0, ACTIVITY_NAME_MAX)} → ${toName}`,
  });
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

  const tenantName = await setTenantDeveloperFlag(ctx.orgId, parsed.data.tenant_id, parsed.data.is_developer);
  if (tenantName === null) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, 'set_tenant_developer', 'tenant', parsed.data.tenant_id);
  await recordActivity({
    orgId: ctx.orgId,
    actorId: ctx.userId,
    action: 'tenant_developer_updated',
    resourceType: 'tenant',
    resourceId: parsed.data.tenant_id,
    summary: `${tenantName.slice(0, ACTIVITY_NAME_MAX)}: ${parsed.data.is_developer ? 'developer' : 'not developer'}`,
  });
  revalidatePath(DELIVERIES_PATH);
  return ok(undefined);
}
