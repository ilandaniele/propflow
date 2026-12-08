'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { verifyAccessCode } from '@/app/actions/access-control';
import { Input } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { reasonMessageKey } from '@/lib/access-control/evaluate';
import type { AccessCheck } from '@/lib/access-control/verify';
import { SubmitButton } from '../FormFeedback';

function AccessResult({ check }: { check: AccessCheck }) {
  const t = useTranslations('accessControl');
  const granted = check.result === 'granted';
  const who = [check.tenantName, check.unitLabel].filter(Boolean).join(' · ');
  return (
    <div
      role="status"
      className={`rounded-lg border px-4 py-3 ${granted ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-red-200 bg-red-50 text-red-800'}`}
    >
      <p className="text-lg font-semibold">{t(granted ? 'granted' : 'denied')}</p>
      {who && <p className="text-sm">{who}</p>}
      {check.result === 'denied' && <p className="text-sm">{t(reasonMessageKey(check.reason))}</p>}
    </div>
  );
}

export function VerifyAccessForm({ initialCode }: { initialCode: string }) {
  const t = useTranslations('accessControl');
  const [state, action] = useActionState<ActionResult<AccessCheck>, FormData>(verifyAccessCode, {});

  return (
    <form action={action} className="space-y-3">
      <Input
        name="code"
        label={t('codeLabel')}
        defaultValue={initialCode}
        required
        maxLength={500}
        autoFocus
        autoComplete="off"
      />
      <SubmitButton label={t('verifySubmit')} />
      {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
      {state.data && <AccessResult check={state.data} />}
    </form>
  );
}
