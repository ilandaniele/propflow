'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { getStatementPdfData } from '@/app/actions/statements';
import { actionErrorMessage } from '@/lib/errors';
import { loadLogoAsPngDataUrl } from '@/lib/receipts/logo-data-url';

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function StatementPdfButton({ statementId }: { statementId: string }) {
  const t = useTranslations('accountStatements.pdf');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const result = await getStatementPdfData(statementId);
      if (result.error || !result.data) throw new Error(result.error ? actionErrorMessage(result.error) : t('error'));
      const labels = {
        title: t('title'), number: t('number'), tenant: t('tenant'), property: t('property'), unit: t('unit'),
        period: t('period'), issueDate: t('issueDate'), dueDate: t('dueDate'), charges: t('charges'), rent: t('rent'),
        additional: t('additional'), payments: t('payments'), noPayments: t('noPayments'), summary: t('summary'),
        previousBalance: t('previousBalance'), overdue: t('overdue'), upcoming: t('upcoming'), totalDue: t('totalDue'),
        asOf: t('asOf'), footer: t('footer'),
      };
      const [{ renderStatementPdfBlob }, logoDataUrl] = await Promise.all([
        import('@/lib/finance/statement-pdf.tsx'),
        loadLogoAsPngDataUrl(result.data.logoUrl),
      ]);
      saveBlob(await renderStatementPdfBlob(result.data, labels, logoDataUrl), `${result.data.number}.pdf`);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('error'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start">
      <button type="button" onClick={download} disabled={busy} className="text-xs font-medium text-brand-600 hover:text-brand-700 underline disabled:opacity-50">
        {busy ? t('generating') : t('download')}
      </button>
      {error && <span role="alert" className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
