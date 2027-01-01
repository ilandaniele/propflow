import { canStaffWrite, requireStaff } from '@/lib/auth/guards';
import { db } from '@/lib/db';
import { payments as paymentsTable } from '@/lib/db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { EmptyState } from '@/components/ui/EmptyState';
import { listReceiptTray } from '@/lib/receipts/queries';
import { OcrReceiptsClient } from './OcrReceiptsClient';
import { ReceiptUploadForm } from './ReceiptUploadForm';

export default async function OcrReceiptsPage() {
  const ctx = await requireStaff('finance', 'read');
  const t = await getTranslations('ocrReceipts');

  const [receipts, pendingPayments] = await Promise.all([
    listReceiptTray(ctx.orgId),
    db
      .select({ id: paymentsTable.id, amount: paymentsTable.amount, paidAt: paymentsTable.paidAt, reference: paymentsTable.reference })
      .from(paymentsTable)
      .where(and(eq(paymentsTable.orgId, ctx.orgId), eq(paymentsTable.status, 'pending')))
      .orderBy(desc(paymentsTable.paidAt))
      .limit(50),
  ]);

  const pendingPaymentsForClient = pendingPayments.map((p) => ({
    id:        p.id,
    amount:    Number(p.amount),
    paid_at:   p.paidAt ? String(p.paidAt) : '',
    reference: p.reference,
  }));

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t('title')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('subtitle')}</p>
        <p className="mt-0.5 text-xs text-amber-600">{t('aiWarning')}</p>
      </div>

      {canStaffWrite(ctx, 'finance') && <ReceiptUploadForm />}

      {receipts.length === 0 ? (
        <EmptyState
          title={t('emptyTitle')}
          description={t('emptyDesc')}
        />
      ) : (
        <OcrReceiptsClient
          receipts={receipts}
          pendingPayments={pendingPaymentsForClient}
        />
      )}
    </div>
  );
}
