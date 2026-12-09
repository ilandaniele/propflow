'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { createCreditNoteAction } from '@/app/actions/einvoices';
import type { ActionResult } from '@/lib/errors';
import { useActionError } from './useActionError';

function SubmitButton() {
  const t = useTranslations('einvoices');
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="text-sm text-red-700 underline disabled:opacity-50">
      {pending ? t('voiding') : t('void')}
    </button>
  );
}

export function CreditNoteButton({ einvoiceId }: { einvoiceId: string }) {
  const t = useTranslations('einvoices');
  const [state, action] = useActionState<ActionResult | null, FormData>(createCreditNoteAction, null);
  const errorMessage = useActionError(state);

  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm(t('voidConfirm'))) e.preventDefault(); }}>
      <input type="hidden" name="einvoice_id" value={einvoiceId} />
      <SubmitButton />
      {errorMessage && <p className="text-xs text-red-600" role="alert">{errorMessage}</p>}
    </form>
  );
}
