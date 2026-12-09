import { uploadFile } from '@/lib/storage';
import { log } from '@/lib/log';
import type { EmitResult } from './providers';

export const EINVOICE_BUCKET = 'einvoices';

const FILE_TYPES = { pdf: 'application/pdf', xml: 'application/xml' } as const;

export interface EinvoiceFileKeys {
  pdfKey?: string;
  xmlKey?: string;
}

export async function storeEinvoiceFiles(orgId: string, einvoiceId: string, files: EmitResult['files']): Promise<EinvoiceFileKeys> {
  const keys: EinvoiceFileKeys = {};
  await Promise.all((Object.keys(FILE_TYPES) as (keyof typeof FILE_TYPES)[]).map(async (ext) => {
    const content = files?.[ext];
    if (!content) return;
    const path = `${orgId}/einvoices/${einvoiceId}.${ext}`;
    try {
      await uploadFile(EINVOICE_BUCKET, path, Buffer.from(content, 'base64'), FILE_TYPES[ext]);
      keys[`${ext}Key`] = path;
    } catch (e) {
      log.warn('[einvoice] file upload failed', { einvoiceId, ext, error: e instanceof Error ? e.message : 'unknown' });
    }
  }));
  return keys;
}
