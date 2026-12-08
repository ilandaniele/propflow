'use client';

import { useActionState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { inviteTeamMemberAction, revokeTeamInvitationAction } from '@/app/actions/team';
import { TEAM_ROLES } from '@/lib/schemas/team';
import type { PendingInvitation } from '@/lib/team/invitations';

function InviteForm() {
  const t = useTranslations('team');
  const [state, formAction, pending] = useActionState(inviteTeamMemberAction, null);
  const conflict = state?.error?.message === 'ALREADY_MEMBER';

  return (
    <form action={formAction} className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-48">
          <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="invite-email">{t('inviteEmail')}</label>
          <input id="invite-email" name="email" type="email" required maxLength={254} className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1" htmlFor="invite-role">{t('roleLabel')}</label>
          <select id="invite-role" name="role" defaultValue="viewer" className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">
            {TEAM_ROLES.map((role) => <option key={role} value={role}>{t(`roles.${role}`)}</option>)}
          </select>
        </div>
        <button type="submit" disabled={pending} className="rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {pending ? t('inviting') : t('invite')}
        </button>
      </div>
      {state?.error && <p role="alert" className="text-xs text-red-600">{conflict ? t('alreadyMember') : t('error')}</p>}
      {state?.data && (
        <div className="space-y-1">
          <p className="text-xs text-green-700">{state.data.emailSent ? t('inviteSent') : t('inviteCopyLink')}</p>
          <input
            readOnly
            aria-label={t('inviteLink')}
            value={state.data.inviteUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
          />
        </div>
      )}
    </form>
  );
}

function RevokeButton({ invitationId }: { invitationId: string }) {
  const t = useTranslations('team');
  const [state, formAction, pending] = useActionState(revokeTeamInvitationAction, null);

  return (
    <form action={formAction} className="flex items-center gap-2">
      <input type="hidden" name="invitation_id" value={invitationId} />
      <button type="submit" disabled={pending} className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50">{t('revoke')}</button>
      {state?.error && <span role="alert" className="text-xs text-red-600">{t('error')}</span>}
    </form>
  );
}

export function TeamInvitations({ invitations }: { invitations: PendingInvitation[] }) {
  const format = useFormatter();
  const t = useTranslations('team');

  return (
    <div className="space-y-4 text-sm">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{t('inviteTitle')}</h2>
        <p className="text-slate-500">{t('inviteDescription')}</p>
      </div>
      <InviteForm />
      {invitations.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('pendingTitle')}</h3>
          <ul className="divide-y divide-slate-100" role="list">
            {invitations.map((inv) => (
              <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="text-slate-900 truncate">{inv.email}</p>
                  <p className="text-xs text-slate-500">{t(`roles.${inv.role}`)} · {t('expires', { date: format.dateTime(inv.expiresAt, { dateStyle: 'medium' }) })}</p>
                </div>
                <RevokeButton invitationId={inv.id} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
