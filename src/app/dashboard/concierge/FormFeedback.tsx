'use client';

import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';

export function SubmitButton({ label, size }: { label: string; size?: 'sm' | 'md' }) {
  const t = useTranslations('concierge');
  const { pending } = useFormStatus();
  return <Button type="submit" size={size} loading={pending} disabled={pending}>{pending ? t('saving') : label}</Button>;
}

export function FormFeedback({ state, successText }: { state: ActionResult; successText: string }) {
  if (state.error) return <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>;
  if ('data' in state) return <p className="text-sm text-emerald-700" role="status">{successText}</p>;
  return null;
}
