import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { canStaffWrite, requireStaff, type AuthContext } from '@/lib/auth/guards';
import { Card } from '@/components/ui/Card';
import { AccessEntryList } from '@/components/access-control/AccessEntryList';
import { listAccessEntries } from '@/lib/access-control/queries';
import { VerifyAccessForm } from './VerifyAccessForm';

export default async function ConciergeAccessPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  let ctx: AuthContext;
  try {
    ctx = await requireStaff('operations', 'read');
  } catch {
    redirect('/login');
  }
  const t = await getTranslations('accessControl');
  const canWrite = canStaffWrite(ctx, 'operations');
  const [{ code }, entries] = await Promise.all([searchParams, listAccessEntries(ctx.orgId)]);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{t('conciergeTitle')}</h1>
        <Link href="/dashboard/concierge" className="text-sm font-medium text-brand-600 hover:underline">{t('backToConcierge')}</Link>
      </div>

      {canWrite && (
        <Card padding="md">
          <h2 className="text-base font-medium text-slate-800 mb-1">{t('verifyTitle')}</h2>
          <p className="text-sm text-slate-500 mb-4">{t('verifyHint')}</p>
          <VerifyAccessForm initialCode={code?.slice(0, 500) ?? ''} />
        </Card>
      )}

      <Card padding="md" className="space-y-3">
        <h2 className="text-base font-medium text-slate-800">{t('logTitle')}</h2>
        <AccessEntryList entries={entries} showResident />
      </Card>
    </div>
  );
}
