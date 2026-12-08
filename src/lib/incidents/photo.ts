import { randomUUID } from 'crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { incidents } from '@/lib/db/schema';
import { uploadFile } from '@/lib/storage';
import { Errors, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES, PhotoUploadSchema } from '@/lib/schemas/incident';

/** The optional `photo` file of an incident form, or null when none was chosen. */
export function photoFromForm(formData: FormData): File | null {
  const file = formData.get('photo');
  return file instanceof File && file.size > 0 ? file : null;
}

/** Validation error for a bad photo, or null when it is acceptable. */
export function validateIncidentPhoto(file: File): ActionResult<never> | null {
  const parsed = PhotoUploadSchema.safeParse({ fileName: file.name, mimeType: file.type, sizeBytes: file.size });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  if (!ALLOWED_MIME_TYPES.includes(file.type as typeof ALLOWED_MIME_TYPES[number])) {
    return Errors.VALIDATION_ERROR({ formErrors: ['Only PNG, JPEG, and WebP images are allowed'], fieldErrors: {} });
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return Errors.VALIDATION_ERROR({ formErrors: ['File must be under 5 MB'], fieldErrors: {} });
  }
  return null;
}

/** Uploads the photo of an existing incident and stores its path. Failures are logged, not thrown. */
export async function attachIncidentPhoto(orgId: string, incidentId: string, file: File): Promise<void> {
  const ext = file.name.split('.').pop() ?? 'jpg';
  const storagePath = `${orgId}/${incidentId}/${randomUUID()}.${ext}`;
  try {
    await uploadFile('incident-photos', storagePath, Buffer.from(await file.arrayBuffer()), file.type, false);
  } catch (err) {
    log.error('[incidentPhoto] upload error', { code: err instanceof Error ? err.message : String(err) });
    return;
  }
  try {
    await db.update(incidents).set({ photoPath: storagePath }).where(and(eq(incidents.id, incidentId), eq(incidents.orgId, orgId)));
  } catch (e) {
    log.error('[incidentPhoto] photo_path update error', { code: e instanceof Error ? e.message : String(e) });
  }
}
