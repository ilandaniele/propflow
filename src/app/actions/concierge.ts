'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth/guards';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { mutationRateLimit } from '@/lib/ratelimit';
import { deleteImage, uploadFile } from '@/lib/storage';
import { ATTACHMENT_INVALID } from '@/lib/messages/attachment';
import { buildConciergeKey, CONCIERGE_BUCKET, PHOTO_INVALID, readLogAttachment, readPackagePhoto } from '@/lib/concierge/files';
import { notifyPackageReceived } from '@/lib/concierge/notify';
import {
  findUnitRecipients,
  insertLogEntry,
  insertPackage,
  markPickedUp,
  propertyBelongsToOrg,
} from '@/lib/concierge/queries';
import { LogEntrySchema, PickupPackageSchema, RegisterPackageSchema } from '@/lib/concierge/schemas';

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function operationsWriter() {
  try { return await requireStaff('operations', 'write'); } catch { return null; }
}

function revalidateConcierge() {
  revalidatePath('/dashboard/concierge');
  revalidatePath('/portal/packages');
}

export async function registerPackage(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await operationsWriter();
  if (!ctx) return Errors.UNAUTHORIZED();
  if (!mutationRateLimit(ctx.userId, 'register-package').success) return Errors.RATE_LIMITED();

  const parsed = RegisterPackageSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const photo = await readPackagePhoto(formData.get('photo'));
  if (!photo.ok) return Errors.VALIDATION_ERROR({ fieldErrors: { photo: [PHOTO_INVALID] }, formErrors: [] });

  const unit = await findUnitRecipients(ctx.orgId, parsed.data.unit_id);
  if (!unit) return Errors.NOT_FOUND();

  const photoPath = photo.attachment ? buildConciergeKey(ctx.orgId, photo.attachment.mime) : null;
  let packageId: string;
  try {
    if (photo.attachment && photoPath) await uploadFile(CONCIERGE_BUCKET, photoPath, photo.attachment.buffer, photo.attachment.mime);
    packageId = await insertPackage({
      orgId: ctx.orgId,
      unitId: parsed.data.unit_id,
      carrier: parsed.data.carrier,
      description: parsed.data.description ?? null,
      photoPath,
      receivedBy: ctx.userId,
    });
  } catch (e) {
    if (photoPath) await deleteImage(CONCIERGE_BUCKET, photoPath).catch(() => undefined);
    log.error('[registerPackage] failed', { error: errorMessage(e) });
    return Errors.INTERNAL();
  }

  await notifyPackageReceived(ctx.orgId, { id: packageId, carrier: parsed.data.carrier, unitLabel: unit.unitLabel }, unit.recipients);
  log.adminAction(ctx.userId, 'register_package', 'package', packageId);
  revalidateConcierge();
  return ok(undefined);
}

export async function markPackagePickedUp(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await operationsWriter();
  if (!ctx) return Errors.UNAUTHORIZED();
  if (!mutationRateLimit(ctx.userId, 'pickup-package').success) return Errors.RATE_LIMITED();

  const parsed = PickupPackageSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const updated = await markPickedUp(ctx.orgId, parsed.data.id, parsed.data.picked_up_by, ctx.userId);
    if (!updated) return Errors.NOT_FOUND();
  } catch (e) {
    log.error('[markPackagePickedUp] failed', { error: errorMessage(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'pickup_package', 'package', parsed.data.id);
  revalidateConcierge();
  return ok(undefined);
}

export async function createLogEntry(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const ctx = await operationsWriter();
  if (!ctx) return Errors.UNAUTHORIZED();
  if (!mutationRateLimit(ctx.userId, 'concierge-log-entry').success) return Errors.RATE_LIMITED();

  const parsed = LogEntrySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const propertyId = parsed.data.property_id ?? null;
  if (propertyId && !(await propertyBelongsToOrg(ctx.orgId, propertyId))) return Errors.NOT_FOUND();

  const file = await readLogAttachment(formData.get('attachment'));
  if (!file.ok) return Errors.VALIDATION_ERROR({ fieldErrors: { attachment: [ATTACHMENT_INVALID] }, formErrors: [] });

  const attachment = file.attachment;
  const attachmentPath = attachment ? buildConciergeKey(ctx.orgId, attachment.mime) : null;
  try {
    if (attachment && attachmentPath) await uploadFile(CONCIERGE_BUCKET, attachmentPath, attachment.buffer, attachment.mime);
    await insertLogEntry({
      orgId: ctx.orgId,
      propertyId,
      shift: parsed.data.shift,
      entryDate: parsed.data.entry_date,
      body: parsed.data.body,
      attachmentPath,
      attachmentName: attachment?.name ?? null,
      attachmentMime: attachment?.mime ?? null,
      createdBy: ctx.userId,
    });
  } catch (e) {
    if (attachmentPath) await deleteImage(CONCIERGE_BUCKET, attachmentPath).catch(() => undefined);
    log.error('[createLogEntry] failed', { error: errorMessage(e) });
    return Errors.INTERNAL();
  }

  revalidatePath('/dashboard/concierge/logbook');
  return ok(undefined);
}
