'use client';

import { useActionState, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { signIn as nextAuthSignIn } from 'next-auth/react';
import { registerWithTeamInviteAction, startGoogleInviteAction } from '@/app/actions/team-invite';
import { Button } from '@/components/ui/Button';

const ERROR_KEYS: Record<string, string> = {
  EMAIL_TAKEN: 'emailTaken',
  INVALID_TOKEN: 'invalidDesc',
  RATE_LIMITED: 'rateLimited',
  VALIDATION_ERROR: 'validation',
};

const inputClass = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500';

export function TeamInviteAccept({ token }: { token: string }) {
  const t = useTranslations('teamInvite');
  const [state, formAction, pending] = useActionState(registerWithTeamInviteAction, null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [googlePending, startGoogle] = useTransition();
  const errorCode = googleError ?? state?.error?.code;

  const continueWithGoogle = () => startGoogle(async () => {
    const res = await startGoogleInviteAction(token);
    if (res.error) {
      setGoogleError(res.error.code);
      return;
    }
    await nextAuthSignIn('google', { callbackUrl: '/auth/callback' });
  });

  return (
    <div className="space-y-4">
      {errorCode && (
        <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-4 py-3">
          {t(ERROR_KEYS[errorCode] ?? 'error')}
        </div>
      )}

      <Button variant="primary" className="w-full" loading={googlePending} disabled={googlePending} onClick={continueWithGoogle}>
        {t('continueGoogle')}
      </Button>
      <p className="text-xs text-slate-400 text-center">{t('googleHint')}</p>

      <div className="flex items-center gap-3">
        <hr className="flex-1 border-slate-200" />
        <span className="text-xs text-slate-400">{t('orCreatePassword')}</span>
        <hr className="flex-1 border-slate-200" />
      </div>

      <form action={formAction} className="space-y-3">
        <input type="hidden" name="token" value={token} />
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="name">{t('fieldName')}</label>
          <input id="name" name="name" required minLength={2} maxLength={120} autoComplete="name" className={inputClass} />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="password">{t('fieldPassword')}</label>
          <input id="password" name="password" type="password" required minLength={8} maxLength={200} autoComplete="new-password" className={inputClass} />
        </div>
        <Button type="submit" variant="secondary" className="w-full" loading={pending} disabled={pending}>
          {t('createAccount')}
        </Button>
      </form>
    </div>
  );
}
