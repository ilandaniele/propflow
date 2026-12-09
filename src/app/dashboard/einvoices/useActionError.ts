'use client';

import { useTranslations } from 'next-intl';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';

export function useActionError(state: ActionResult | null): string | undefined {
  const t = useTranslations('einvoices');
  if (!state?.error) return undefined;
  const reason = (state.error.details as { reason?: string } | undefined)?.reason;
  const reasonKey = `errors.${reason}`;
  return reason ? t(reasonKey) : actionErrorMessage(state.error);
}
