import { buildCopyPath } from '@/lib/airtable-final/attachments';
import { readMessageAttachment, type ReadAttachmentResult } from '@/lib/messages/attachment';
import type { MessageAttachmentMime } from '@/lib/messages/schemas';

export const CONCIERGE_BUCKET = 'concierge';
export const PHOTO_INVALID = 'Photo must be a JPEG, PNG or WebP image up to 5 MB.';

export { readMessageAttachment as readLogAttachment };

/** Same checks as message attachments (type sniff, 5 MB), restricted to images. */
export async function readPackagePhoto(value: FormDataEntryValue | null): Promise<ReadAttachmentResult> {
  const result = await readMessageAttachment(value);
  if (result.ok && result.attachment && !result.attachment.mime.startsWith('image/')) return { ok: false };
  return result;
}

export function buildConciergeKey(orgId: string, mime: MessageAttachmentMime): string {
  return buildCopyPath(orgId, CONCIERGE_BUCKET, mime);
}
