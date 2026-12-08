'use client';

import { useTranslations } from 'next-intl';
import { STATEMENT_SEND_STATUSES } from '@/lib/finance/statement-status';
import { STATEMENT_VIEWS, type StatementView } from '@/lib/schemas/statement';

interface StatementFiltersProps {
  view: StatementView;
  status: string;
}

const selectClass = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700';

export function StatementFilters({ view, status }: StatementFiltersProps) {
  const t = useTranslations('accountStatements');
  const submitOnChange = (event: React.ChangeEvent<HTMLSelectElement>) => event.currentTarget.form?.requestSubmit();

  return (
    <form method="get" className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm text-slate-600">
        {t('filters.view')}
        <select name="view" defaultValue={view} onChange={submitOnChange} className={selectClass}>
          {STATEMENT_VIEWS.map((value) => <option key={value} value={value}>{t(`filters.views.${value}`)}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-600">
        {t('filters.status')}
        <select name="status" defaultValue={status} onChange={submitOnChange} className={selectClass}>
          <option value="all">{t('filters.allStatuses')}</option>
          {STATEMENT_SEND_STATUSES.map((value) => <option key={value} value={value}>{t(`status.${value}`)}</option>)}
        </select>
      </label>
    </form>
  );
}
