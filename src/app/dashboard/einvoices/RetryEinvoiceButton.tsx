'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { retryEinvoiceAction } from '@/app/actions/einvoices';
import type { ActionResult } from '@/lib/errors';
import { useActionError } from './useActionError';

function SubmitButton() {
  const t = useTranslations('einvoices');
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="text-sm text-blue-700 underline disabled:opacity-50">
      {pending ? t('retrying') : t('retry')}
    </button>
  );
}

export function RetryEinvoiceButton({ einvoiceId }: { einvoiceId: string }) {
  const [state, action] = useActionState<ActionResult | null, FormData>(retryEinvoiceAction, null);
  const errorMessage = useActionError(state);

  return (
    <form action={action}>
      <input type="hidden" name="einvoice_id" value={einvoiceId} />
      <SubmitButton />
      {errorMessage && <p className="text-xs text-red-600" role="alert">{errorMessage}</p>}
    </form>
  );
}
