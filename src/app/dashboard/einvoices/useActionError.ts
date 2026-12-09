'use client';

import { useTranslations } from 'next-intl';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';

export function useActionError(state: ActionResult | null): string | undefined {
  const t = useTranslations('einvoices');
  if (!state?.error) return undefined;
  const { reason, message } = (state.error.details as { reason?: string; message?: string | null } | undefined) ?? {};
  const reasonKey = `errors.${reason}`;
  // Provider reasons carry the provider's own message (or a code such as timeout) for the admin to read.
  return reason ? t(reasonKey, { message: message ?? '' }) : actionErrorMessage(state.error);
}
