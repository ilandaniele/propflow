'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { generatePreventiveOrders } from '@/app/actions/maintenance';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';

export function GenerateOrdersButton() {
  const t = useTranslations('maintenance');
  const [state, formAction, pending] = useActionState<ActionResult<{ created: number }> | null, FormData>(generatePreventiveOrders, null);

  return (
    <form action={formAction} className="flex items-center gap-2">
      <Button type="submit" variant="secondary" loading={pending}>{t('generate')}</Button>
      <span role="status" className="text-xs text-slate-500">
        {state?.data && t('generated', { count: state.data.created })}
        {state?.error && <span className="text-red-600">{actionErrorMessage(state.error)}</span>}
      </span>
    </form>
  );
}
