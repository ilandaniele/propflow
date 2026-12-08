'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { markPackagePickedUp } from '@/app/actions/concierge';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { SubmitButton } from './FormFeedback';

export function PickupForm({ id }: { id: string }) {
  const t = useTranslations('concierge');
  const [state, action] = useActionState<ActionResult, FormData>(markPackagePickedUp, {});

  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input
        name="picked_up_by"
        required
        maxLength={120}
        aria-label={t('pickedUpByLabel')}
        placeholder={t('pickedUpByLabel')}
        className="w-40 rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
      <SubmitButton size="sm" label={t('pickupSubmit')} />
      {state.error && <span className="text-xs text-red-600" role="alert">{actionErrorMessage(state.error)}</span>}
    </form>
  );
}
