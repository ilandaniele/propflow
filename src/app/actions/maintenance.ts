'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { attachIncidentPhoto, photoFromForm, validateIncidentPhoto } from '@/lib/incidents/photo';
import { CreateMaintenanceRequestSchema, SetMaintenanceStatusSchema } from '@/lib/schemas/maintenance';
import { createMaintenanceRequest as saveRequest, generateDueOrders, setOrderStatus } from '@/lib/maintenance/orders';

function revalidateMaintenance() {
  revalidatePath('/dashboard/maintenance', 'layout');
  revalidatePath('/dashboard/incidents');
  revalidatePath('/dashboard');
}

function textEntries(formData: FormData) {
  return Object.fromEntries([...formData.entries()].filter(([, value]) => typeof value === 'string'));
}

export async function createMaintenanceRequest(
  _prev: ActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ id: string }>> {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'create-maintenance-request');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = CreateMaintenanceRequestSchema.safeParse(textEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const photo = photoFromForm(formData);
  const photoError = photo && validateIncidentPhoto(photo);
  if (photoError) return photoError;

  const result = await saveRequest(ctx.orgId, ctx.userId, parsed.data);
  if (result.status === 'not_found') return Errors.NOT_FOUND();
  if (photo) await attachIncidentPhoto(ctx.orgId, result.incidentId, photo);

  log.adminAction(ctx.userId, 'create_maintenance_request', 'incident', result.incidentId);
  revalidateMaintenance();
  return ok({ id: result.incidentId });
}

export async function setMaintenanceStatus(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'set-maintenance-status');
  if (!rl.success) return Errors.RATE_LIMITED();

  const parsed = SetMaintenanceStatusSchema.safeParse(textEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const result = await setOrderStatus(ctx.orgId, ctx.userId, parsed.data.id, parsed.data.status, new Date());
  if (result.status === 'not_found') return Errors.NOT_FOUND();
  if (result.status === 'invalid_transition') return Errors.CONFLICT('That status change is not allowed');

  log.adminAction(ctx.userId, 'set_maintenance_status', 'incident', parsed.data.id);
  revalidateMaintenance();
  revalidatePath(`/dashboard/incidents/${parsed.data.id}`);
  return ok(undefined);
}

export async function generatePreventiveOrders(
  _prev: ActionResult<{ created: number }> | null,
  _formData: FormData,
): Promise<ActionResult<{ created: number }>> {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { return Errors.UNAUTHORIZED(); }

  const rl = mutationRateLimit(ctx.userId, 'generate-preventive-orders');
  if (!rl.success) return Errors.RATE_LIMITED();

  const result = await generateDueOrders(new Date().toISOString().slice(0, 10), ctx.orgId);
  log.adminAction(ctx.userId, 'generate_preventive_orders', 'organization', ctx.orgId);
  revalidateMaintenance();
  return ok(result);
}
