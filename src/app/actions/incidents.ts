'use server';

import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { incidents, incidentComments, incidentStatusEvents, tenants, notificationInbox } from '@/lib/db/schema';
import { eq, and, asc } from 'drizzle-orm';
import { canStaffWrite, requireStaff, requireUser } from '@/lib/auth/guards';
import { attachIncidentPhoto, photoFromForm, validateIncidentPhoto } from '@/lib/incidents/photo';
import { Errors, ok } from '@/lib/errors';
import {
  CreateIncidentSchema,
  UpdateIncidentSchema,
  AddCommentSchema,
} from '@/lib/schemas/incident';
import { log } from '@/lib/log';
import { mutationRateLimit } from '@/lib/ratelimit';
import { orgOwnsRefs } from '@/lib/org-refs';
import { saveIncidentSchedule } from '@/lib/incidents/schedule';
import { recordActivity } from '@/lib/activity/record';
import { tenantOwnsIncident } from '@/lib/incidents/ownership';
import { findTenantActiveUnit } from '@/lib/visitors/queries';
import { recordPreventiveCompletion } from '@/lib/maintenance/orders';
import { buildStatusNotification, statusChanged, type IncidentStatus } from '@/lib/incidents/status-notification';
import type { ActionResult } from '@/lib/errors';

export async function createIncident(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireUser(); } catch { return Errors.UNAUTHORIZED(); }
  if (!canStaffWrite(ctx, 'operations')) return Errors.FORBIDDEN();
  if (!mutationRateLimit(ctx.userId, 'create-incident').success) return Errors.RATE_LIMITED();

  const parsed = CreateIncidentSchema.safeParse(Object.fromEntries(
    [...formData.entries()].filter(([, v]) => typeof v === 'string')
  ));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const photoFile = photoFromForm(formData);
  if (photoFile) {
    const photoError = validateIncidentPhoto(photoFile);
    if (photoError) return photoError;
  }

  // B4: For tenant callers always derive tenant_id server-side from DB,
  // IGNORING any client-supplied tenant_id to prevent tenant impersonation.
  let tenantId: string | null;
  let unitId = parsed.data.unit_id || null;
  let propertyId = parsed.data.property_id || null;
  if (ctx.role === 'tenant') {
    const [tenantRows, activeUnit] = await Promise.all([
      db
        .select({ id: tenants.id })
        .from(tenants)
        .where(and(eq(tenants.profileId, ctx.userId), eq(tenants.orgId, ctx.orgId)))
        .orderBy(asc(tenants.createdAt), asc(tenants.id))
        .limit(1),
      findTenantActiveUnit(ctx.orgId, ctx.userId),
    ]);
    tenantId = activeUnit?.tenantId ?? tenantRows[0]?.id ?? null;
    unitId = activeUnit?.unitId ?? null;
    propertyId = activeUnit?.propertyId ?? null;
  } else {
    tenantId = parsed.data.tenant_id || null;
    // Admin-supplied references must belong to the caller's org, never to another one.
    if (!(await orgOwnsRefs(ctx.orgId, { tenantId, unitId, propertyId }))) return Errors.NOT_FOUND();
  }

  // Insert incident row first — DB generates the real UUID.
  let newIncidentId: string;
  try {
    const rows = await db
      .insert(incidents)
      .values({
        orgId: ctx.orgId,
        createdBy: ctx.userId,
        tenantId: tenantId || null,
        unitId,
        propertyId,
        category: parsed.data.category,
        title: parsed.data.title,
        description: parsed.data.description,
        priority: parsed.data.priority,
        status: 'pending',
        photoPath: null,
      })
      .returning({ id: incidents.id });

    if (!rows[0]) throw new Error('No row returned');
    newIncidentId = rows[0].id;
  } catch (e) {
    log.error('[createIncident] db insert error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  if (photoFile) await attachIncidentPhoto(ctx.orgId, newIncidentId, photoFile);

  revalidatePath('/dashboard/incidents');
  revalidatePath('/portal/incidents');
  return ok(undefined);
}

export async function updateIncident(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { return Errors.UNAUTHORIZED(); }

  const parsed = UpdateIncidentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const { id, estimated_on: estimatedOn, ...updates } = parsed.data;

  // Verify incident belongs to this org
  const existing = await db
    .select({ id: incidents.id, status: incidents.status, title: incidents.title, tenantProfileId: tenants.profileId })
    .from(incidents)
    .leftJoin(tenants, and(eq(tenants.id, incidents.tenantId), eq(tenants.orgId, ctx.orgId)))
    .where(and(eq(incidents.id, id), eq(incidents.orgId, ctx.orgId)))
    .limit(1);

  if (!existing[0]) return Errors.NOT_FOUND();

  const updateData: Partial<typeof incidents.$inferInsert> = {
    ...updates,
    assignedTo: updates.assigned_to || null,
    updatedAt: new Date(),
  };

  if (updates.status === 'solved' && existing[0].status !== 'solved') {
    updateData.resolvedAt = new Date();
  }

  const changed = statusChanged(existing[0].status, updates.status);
  const notification = changed
    ? await buildStatusNotification(
        { orgId: ctx.orgId, incidentId: id, incidentTitle: updates.title ?? existing[0].title, tenantProfileId: existing[0].tenantProfileId },
        updates.status as IncidentStatus,
      )
    : null;

  try {
    const update = db
      .update(incidents)
      .set(updateData)
      .where(and(eq(incidents.id, id), eq(incidents.orgId, ctx.orgId)));
    if (estimatedOn !== undefined) await saveIncidentSchedule(ctx.orgId, id, estimatedOn || null);
    if (changed) {
      const event = db.insert(incidentStatusEvents).values({
        orgId: ctx.orgId, incidentId: id, fromStatus: existing[0].status, toStatus: updates.status as IncidentStatus, changedBy: ctx.userId,
      });
      if (notification) await db.batch([update, event, db.insert(notificationInbox).values(notification)]);
      else await db.batch([update, event]);
    } else {
      await update;
    }
  } catch (e) {
    log.error('[updateIncident] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'update_incident', 'incident', id);
  if (updateData.resolvedAt) {
    await recordPreventiveCompletion(ctx.orgId, id, ctx.userId, updateData.resolvedAt.toISOString().slice(0, 10));
    await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'incident_resolved', resourceType: 'incident', resourceId: id });
  }
  revalidatePath('/dashboard/incidents');
  revalidatePath(`/dashboard/incidents/${id}`);
  return ok(undefined);
}

export async function addIncidentComment(
  _prev: ActionResult,
  formData: FormData
): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireUser(); } catch { return Errors.UNAUTHORIZED(); }
  if (!canStaffWrite(ctx, 'operations')) return Errors.FORBIDDEN();

  const parsed = AddCommentSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  // Verify incident is accessible and belongs to org
  const incidentRows = await db
    .select({ id: incidents.id })
    .from(incidents)
    .where(and(eq(incidents.id, parsed.data.incident_id), eq(incidents.orgId, ctx.orgId)))
    .limit(1);

  if (!incidentRows[0]) return Errors.NOT_FOUND();
  if (ctx.role === 'tenant' && !(await tenantOwnsIncident(ctx.orgId, ctx.userId, parsed.data.incident_id))) {
    return Errors.NOT_FOUND();
  }

  try {
    await db.insert(incidentComments).values({
      orgId: ctx.orgId,
      incidentId: parsed.data.incident_id,
      authorId: ctx.userId,
      body: parsed.data.body,
    });
  } catch (e) {
    log.error('[addIncidentComment] db error', { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }

  revalidatePath(`/dashboard/incidents/${parsed.data.incident_id}`);
  revalidatePath(`/portal/incidents/${parsed.data.incident_id}`);
  return ok(undefined);
}
