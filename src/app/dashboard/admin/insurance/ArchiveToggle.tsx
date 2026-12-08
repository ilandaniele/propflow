'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { setInsurancePolicyArchived } from '@/app/actions/insurance';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';

export function ArchiveToggle({ id, archived }: { id: string; archived: boolean }) {
  const t = useTranslations('insurance');
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(setInsurancePolicyArchived, null);

  return (
    <form action={formAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={archived ? 'false' : 'true'} />
      <Button type="submit" size="sm" variant="ghost" loading={pending}>{archived ? t('restore') : t('archive')}</Button>
      {state?.error && <p role="alert" className="text-xs text-red-600">{actionErrorMessage(state.error)}</p>}
    </form>
  );
}
