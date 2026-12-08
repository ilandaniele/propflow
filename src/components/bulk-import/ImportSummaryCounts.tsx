'use client';

import { useTranslations } from 'next-intl';
import type { ImportSummary } from '@/lib/bulk-import/types';

const TONES: Record<keyof ImportSummary, string> = {
  created: 'bg-emerald-50 text-emerald-800',
  updated: 'bg-sky-50 text-sky-800',
  failed:  'bg-red-50 text-red-800',
};

export function ImportSummaryCounts({ summary }: { summary: ImportSummary }) {
  const t = useTranslations('bulkImport.summary');
  const keys = Object.keys(TONES) as (keyof ImportSummary)[];

  return (
    <dl className="grid grid-cols-3 gap-2">
      {keys.map((key) => (
        <div key={key} className={`rounded-lg px-3 py-2 ${TONES[key]}`}>
          <dt className="text-xs font-medium">{t(key)}</dt>
          <dd className="text-xl font-semibold tabular-nums">{summary[key]}</dd>
        </div>
      ))}
    </dl>
  );
}
