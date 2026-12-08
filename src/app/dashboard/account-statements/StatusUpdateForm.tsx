'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { updateStatementStatus, type UpdateStatementStatusResult } from '@/app/actions/statements';
import { STATEMENT_SEND_STATUSES } from '@/lib/finance/statement-status';

export const STATUS_FORM_ID = 'statement-status-form';

/** Row checkboxes elsewhere in the page join this form through their `form` attribute. */
export function StatusUpdateForm() {
  const t = useTranslations('accountStatements');
  const [state, formAction, pending] = useActionState<UpdateStatementStatusResult | null, FormData>(updateStatementStatus, null);

  return (
    <form id={STATUS_FORM_ID} action={formAction} className="flex flex-wrap items-center gap-3">
      <label className="flex items-center gap-2 text-sm text-slate-600">
        {t('bulk.markAs')}
        <select name="status" defaultValue="to_send" className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700">
          {STATEMENT_SEND_STATUSES.map((value) => <option key={value} value={value}>{t(`status.${value}`)}</option>)}
        </select>
      </label>
      <Button type="submit" size="sm" loading={pending}>{t('bulk.apply')}</Button>
      <span className="text-xs text-slate-500">{t('bulk.hint')}</span>
      {state?.error && <span role="alert" className="text-xs text-red-600">{state.error.message}</span>}
      {state?.data && <span role="status" className="text-xs text-green-700">{t('bulk.done', state.data)}</span>}
    </form>
  );
}
