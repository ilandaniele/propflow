import { desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { receiptUploads } from '@/lib/db/schema';

const RECEIPT_TRAY_LIMIT = 50;

export type ReceiptTrayItem = Awaited<ReturnType<typeof listReceiptTray>>[number];

export function listReceiptTray(orgId: string) {
  return db
    .select({
      id: receiptUploads.id,
      filePath: receiptUploads.filePath,
      ocrStatus: receiptUploads.ocrStatus,
      ocrError: receiptUploads.ocrError,
      extractedAmount: receiptUploads.extractedAmount,
      extractedDate: receiptUploads.extractedDate,
      extractedVendor: receiptUploads.extractedVendor,
      confidence: receiptUploads.confidence,
      createdAt: receiptUploads.createdAt,
    })
    .from(receiptUploads)
    .where(eq(receiptUploads.orgId, orgId))
    .orderBy(desc(receiptUploads.createdAt))
    .limit(RECEIPT_TRAY_LIMIT);
}
