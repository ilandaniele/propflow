'use client';

import { useTranslations } from 'next-intl';
import type { PlannedRow } from '@/lib/bulk-import/types';

export function ImportErrorList({ rows }: { rows: PlannedRow[] }) {
  const t = useTranslations('bulkImport');
  const failed = rows.filter((row) => row.action === 'error');
  if (failed.length === 0) return null;

  return (
    <section>
      <h3 className="mb-2 text-sm font-medium text-slate-900">{t('errorsTitle')}</h3>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {failed.map((row) => (
          <li key={row.rowNumber} className="flex gap-3 px-3 py-2">
            <span className="shrink-0 font-medium tabular-nums text-slate-500">{t('row', { row: row.rowNumber })}</span>
            <span className="min-w-0 flex-1">
              {row.label && <span className="mr-2 font-medium text-slate-800">{row.label}</span>}
              <span className="text-red-700">
                {row.issues.map((issue) => t(`issue.${issue.code}`, { field: issue.field })).join(' · ')}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
