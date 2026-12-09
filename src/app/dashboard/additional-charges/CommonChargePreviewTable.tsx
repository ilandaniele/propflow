'use client';

import { useTranslations } from 'next-intl';
import type { CommonChargePreview } from '@/app/actions/common-charges';
import { BASE_CURRENCY } from '@/lib/finance/currency';
import { formatAmount } from '@/lib/finance/month';

const money = (amount: string) => formatAmount(BASE_CURRENCY, Number(amount));

export function CommonChargePreviewTable({ preview }: { preview: CommonChargePreview }) {
  const t = useTranslations('commonCharges');
  const hasUnbilled = Number(preview.unbilledAmount) > 0;
  const hasPayroll = Number(preview.payrollAmount) > 0;

  return (
    <div className="space-y-2">
      {hasPayroll && (
        <p className="text-sm text-slate-700">
          {t('previewPayroll', { payroll: money(preview.payrollAmount), total: money(preview.totalAmount) })}
        </p>
      )}
      <p className="text-sm text-slate-700">
        {t('previewSummary', { units: preview.rows.length, billed: money(preview.billedAmount) })}
        {hasUnbilled && <span className="text-amber-700"> {t('previewUnbilled', { amount: money(preview.unbilledAmount) })}</span>}
      </p>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm" aria-label={t('previewTitle')}>
          <thead className="sticky top-0 bg-slate-50">
            <tr className="border-b border-slate-200">
              <th scope="col" className="text-left px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('colUnit')}</th>
              <th scope="col" className="text-left px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('colTenant')}</th>
              <th scope="col" className="text-right px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('colAmount')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {preview.rows.map((row) => (
              <tr key={row.unitId}>
                <td className="px-4 py-2 font-medium text-slate-900">{row.label}</td>
                <td className="px-4 py-2 text-slate-600">
                  {row.tenants.length > 0 ? row.tenants.join(', ') : <span className="text-amber-700">{t('noContract')}</span>}
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-900">{money(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
