'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { autoMatchBankStatement } from '@/app/actions/bank-reconciliation';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';

export function AutoMatchButton() {
  const t = useTranslations('bankReconciliation.autoMatch');
  const [state, formAction, pending] = useActionState<ActionResult<{ matched: number }> | null, FormData>(autoMatchBankStatement, null);

  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant="secondary" loading={pending}>{t('submit')}</Button>
      {state?.data && <span role="status" className="text-xs text-emerald-700">{t('result', state.data)}</span>}
      {state?.error && <span role="alert" className="text-xs text-red-600">{actionErrorMessage(state.error)}</span>}
    </form>
  );
}
