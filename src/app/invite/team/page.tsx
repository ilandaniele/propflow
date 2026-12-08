import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { auth } from '@/auth';
import { InviteTokenSchema } from '@/lib/schemas/team';
import { peekTeamInvitation } from '@/lib/team/invitations';
import { TeamInviteAccept } from './TeamInviteAccept';

export const dynamic = 'force-dynamic';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-md w-full space-y-6">{children}</div>
    </div>
  );
}

export default async function TeamInvitePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const t = await getTranslations('teamInvite');
  const token = InviteTokenSchema.safeParse((await searchParams).token);
  const invite = token.success ? await peekTeamInvitation(token.data) : null;

  if (!token.success || !invite) {
    return (
      <Shell>
        <h1 className="text-xl font-semibold text-slate-900 text-center">{t('invalidTitle')}</h1>
        <p className="text-sm text-slate-600 text-center">{t('invalidDesc')}</p>
        <Link href="/login" className="block text-center text-sm font-medium text-brand-600 hover:underline">{t('goToLogin')}</Link>
      </Shell>
    );
  }

  const session = await auth();
  const tAll = await getTranslations();

  return (
    <Shell>
      <div className="text-center space-y-1">
        <h1 className="text-xl font-semibold text-slate-900">{t('title', { orgName: invite.orgName })}</h1>
        <p className="text-sm text-slate-500">{t('roleHint', { role: tAll(`team.roles.${invite.role}`) })}</p>
        <p className="text-xs text-slate-400">{t('emailHint', { maskedEmail: invite.maskedEmail })}</p>
      </div>
      {session?.user ? (
        <div className="space-y-3 text-center">
          <p className="text-sm text-slate-600">{t('signedInNotice')}</p>
          <Link href="/dashboard" className="text-sm font-medium text-brand-600 hover:underline">{t('goToDashboard')}</Link>
        </div>
      ) : (
        <TeamInviteAccept token={token.data} />
      )}
    </Shell>
  );
}
