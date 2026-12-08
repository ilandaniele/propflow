'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { updateAmenityRules } from '@/app/actions/amenities';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';
import { BookingRulesFields, type BookingRulesDefaults } from '@/components/amenities/BookingRulesFields';

export function AmenityRulesForm({ amenityId, rules }: { amenityId: string; rules: BookingRulesDefaults }) {
  const t = useTranslations('amenities.rules');
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(updateAmenityRules, null);

  return (
    <details className="bg-white rounded-xl border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">{t('open')}</summary>
      <form action={formAction} className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        <input type="hidden" name="id" value={amenityId} />
        <BookingRulesFields defaults={rules} />
        <div className="sm:col-span-2 flex items-center gap-3">
          <Button type="submit" loading={pending}>{t('submit')}</Button>
          {state?.error && <p role="alert" className="text-sm text-red-600">{actionErrorMessage(state.error)}</p>}
          {state && !state.error && <p className="text-sm text-green-700">{t('saved')}</p>}
        </div>
      </form>
    </details>
  );
}
