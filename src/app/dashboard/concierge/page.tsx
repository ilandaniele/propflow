import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { canStaffWrite, requireStaff, type AuthContext } from '@/lib/auth/guards';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { DaysWaitingBadge } from '@/components/concierge/DaysWaitingBadge';
import { daysWaiting } from '@/lib/concierge/age';
import { listPendingPackages, listRecentPickups, listUnitOptions } from '@/lib/concierge/queries';
import { formatDateTime } from '@/lib/format-date';
import { RegisterPackageForm } from './RegisterPackageForm';
import { PickupForm } from './PickupForm';

const th = 'py-2 pr-4 font-medium text-slate-600';

export default async function ConciergePage() {
  let ctx: AuthContext;
  try {
    ctx = await requireStaff('operations', 'read');
  } catch {
    redirect('/login');
  }
  const canWrite = canStaffWrite(ctx, 'operations');
  const t = await getTranslations('concierge');
  const [pending, pickups, unitOptions] = await Promise.all([
    listPendingPackages(ctx.orgId),
    listRecentPickups(ctx.orgId),
    canWrite ? listUnitOptions(ctx.orgId) : Promise.resolve([]),
  ]);
  const now = new Date();

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{t('title')}</h1>
        <div className="flex gap-4">
          <Link href="/dashboard/concierge/access" className="text-sm font-medium text-brand-600 hover:underline">{t('openAccess')}</Link>
          <Link href="/dashboard/concierge/logbook" className="text-sm font-medium text-brand-600 hover:underline">{t('openLogbook')}</Link>
        </div>
      </div>

      {canWrite && (
        <Card padding="md">
          <h2 className="text-base font-medium text-slate-800 mb-4">{t('registerTitle')}</h2>
          <RegisterPackageForm units={unitOptions} />
        </Card>
      )}

      <section className="space-y-3">
        <h2 className="text-base font-medium text-slate-800">{t('pendingTitle', { count: pending.length })}</h2>
        {pending.length === 0 ? (
          <EmptyState title={t('pendingEmptyTitle')} description={t('pendingEmptyDesc')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left">
                  <th className={th}>{t('colUnit')}</th>
                  <th className={th}>{t('colCarrier')}</th>
                  <th className={th}>{t('colReceived')}</th>
                  <th className={th}>{t('colWaiting')}</th>
                  <th className={th}>{t('colPhoto')}</th>
                  {canWrite && <th className={th}>{t('colPickup')}</th>}
                </tr>
              </thead>
              <tbody>
                {pending.map((p) => {
                  const days = daysWaiting(p.receivedAt, now);
                  return (
                    <tr key={p.id} className="border-b border-slate-50 hover:bg-slate-50 align-middle">
                      <td className="py-2 pr-4 text-slate-900">{p.propertyName} · {p.unitLabel}</td>
                      <td className="py-2 pr-4 text-slate-700">
                        {p.carrier}
                        {p.description && <span className="block text-xs text-slate-500">{p.description}</span>}
                      </td>
                      <td className="py-2 pr-4 text-slate-600 tabular-nums">{formatDateTime(p.receivedAt)}</td>
                      <td className="py-2 pr-4"><DaysWaitingBadge days={days} label={t('daysWaiting', { days })} /></td>
                      <td className="py-2 pr-4">
                        {p.photoPath ? (
                          <a href={`/api/concierge/packages/${p.id}/photo`} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">{t('viewPhoto')}</a>
                        ) : <span className="text-slate-400">—</span>}
                      </td>
                      {canWrite && <td className="py-2 pr-4"><PickupForm id={p.id} /></td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-medium text-slate-800">{t('recentPickupsTitle')}</h2>
        {pickups.length === 0 ? (
          <p className="text-sm text-slate-500">{t('recentPickupsEmpty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left">
                  <th className={th}>{t('colUnit')}</th>
                  <th className={th}>{t('colCarrier')}</th>
                  <th className={th}>{t('colPickedUpAt')}</th>
                  <th className={th}>{t('colPickedUpBy')}</th>
                </tr>
              </thead>
              <tbody>
                {pickups.map((p) => (
                  <tr key={p.id} className="border-b border-slate-50">
                    <td className="py-2 pr-4 text-slate-900">{p.propertyName} · {p.unitLabel}</td>
                    <td className="py-2 pr-4 text-slate-700">{p.carrier}</td>
                    <td className="py-2 pr-4 text-slate-600 tabular-nums">{p.pickedUpAt ? formatDateTime(p.pickedUpAt) : '—'}</td>
                    <td className="py-2 pr-4 text-slate-700">{p.pickedUpBy ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
