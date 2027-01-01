'use client';

import { useTransition, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { matchReceiptToPayment } from '@/app/actions/finance';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { ReceiptTrayItem } from '@/lib/receipts/queries';
import { formatDate } from '@/lib/format-date';

interface PendingPayment {
  id: string;
  amount: number;
  paid_at: string;
  reference: string | null;
}

interface Props {
  receipts: ReceiptTrayItem[];
  pendingPayments: PendingPayment[];
}

export function OcrReceiptsClient({ receipts, pendingPayments }: Props) {
  const t = useTranslations('ocrReceiptsClient');
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [matchingReceiptId, setMatchingReceiptId] = useState<string | null>(null);
  const [selectedPayment, setSelectedPayment] = useState<string>('');
  const [message, setMessage] = useState<string>('');

  function handleMatch(receiptId: string) {
    if (!selectedPayment) return;
    const formData = new FormData();
    formData.set('receipt_id', receiptId);
    formData.set('payment_id', selectedPayment);
    startTransition(async () => {
      const result = await matchReceiptToPayment({}, formData);
      if (result.error) {
        setMessage(result.error.message);
      } else {
        setMessage(t('matchedSuccess'));
        setMatchingReceiptId(null);
        setSelectedPayment('');
      }
    });
  }

  function handleOcr(receiptId: string) {
    startTransition(async () => {
      const res = await fetch('/api/receipts/ocr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receipt_id: receiptId }),
      });
      const reply: { status?: string } = res.ok ? await res.json() : {};
      const extracted = reply.status === 'extracted' || reply.status === 'already_extracted';
      setMessage(t(extracted ? 'ocrDone' : 'ocrFailed'));
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {message && (
        <div className="p-3 bg-blue-50 text-blue-800 rounded-lg text-sm">{message}</div>
      )}
      {receipts.map((r) => (
        <div key={r.id} className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white">
          <div className="flex items-start justify-between flex-wrap gap-2">
            <div>
              <p className="text-sm font-medium text-slate-900 truncate max-w-xs">{r.filePath.split('/').pop()}</p>
              <p className="text-xs text-slate-500 mt-0.5">{formatDate(r.createdAt)}</p>
            </div>
            <StatusPill status={r.ocrStatus} />
          </div>

          {(r.ocrStatus === 'extracted' || r.ocrStatus === 'matched') && (
            <div className="text-xs text-slate-600 grid grid-cols-2 gap-1 bg-slate-50 rounded p-2">
              <span className="font-medium">{t('amountLabel')}</span>
              <span>{r.extractedAmount ? `S/ ${Number(r.extractedAmount).toLocaleString('es-PE', { minimumFractionDigits: 2 })}` : '—'}</span>
              <span className="font-medium">{t('dateLabel')}</span>
              <span>{r.extractedDate ?? '—'}</span>
              <span className="font-medium">{t('vendorLabel')}</span>
              <span>{r.extractedVendor ?? '—'}</span>
              <span className="font-medium">{t('confidenceLabel')}</span>
              <span>{r.confidence != null ? `${Math.round(Number(r.confidence) * 100)}%` : '—'}</span>
            </div>
          )}

          {r.ocrError && (
            <p className="text-xs text-red-600">{r.ocrError}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {(r.ocrStatus === 'pending' || r.ocrStatus === 'failed') && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => handleOcr(r.id)}
                disabled={isPending}
              >
                {t('runOcr')}
              </Button>
            )}

            {r.ocrStatus === 'extracted' && (
              matchingReceiptId === r.id ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <select
                    className="text-xs border border-slate-200 rounded px-2 py-1"
                    value={selectedPayment}
                    onChange={e => setSelectedPayment(e.target.value)}
                    aria-label="Select payment to match"
                  >
                    <option value="">{t('selectPayment')}</option>
                    {pendingPayments.map(p => (
                      <option key={p.id} value={p.id}>
                        ${p.amount} — {formatDate(p.paid_at)}{p.reference ? ` (${p.reference})` : ''}
                      </option>
                    ))}
                  </select>
                  <Button size="sm" onClick={() => handleMatch(r.id)} disabled={isPending || !selectedPayment}>
                    {t('confirmMatch')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setMatchingReceiptId(null)}>
                    {t('cancel')}
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setMatchingReceiptId(r.id)}
                  disabled={isPending}
                >
                  {t('matchToPayment')}
                </Button>
              )
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
