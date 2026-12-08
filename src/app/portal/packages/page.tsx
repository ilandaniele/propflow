import { getTranslations } from 'next-intl/server';
import { requireTenant } from '@/lib/auth/guards';
import { Card } from '@/components/ui/Card';
import { DaysWaitingBadge } from '@/components/concierge/DaysWaitingBadge';
import { daysWaiting } from '@/lib/concierge/age';
import { listUnitPackages } from '@/lib/concierge/queries';
import { formatDateTime } from '@/lib/format-date';
import { findTenantActiveUnit } from '@/lib/visitors/queries';

export default async function PortalPackagesPage() {
  const ctx = await requireTenant();
  const t = await getTranslations('concierge');
  const tenantUnit = await findTenantActiveUnit(ctx.orgId, ctx.userId);
  const packages = tenantUnit ? await listUnitPackages(ctx.orgId, tenantUnit.unitId) : [];
  const pending = packages.filter((p) => !p.pickedUpAt);
  const collected = packages.filter((p) => p.pickedUpAt);
  const now = new Date();

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">{t('portalTitle')}</h1>
      {!tenantUnit ? (
        <p className="text-sm text-slate-500">{t('portalNoUnit')}</p>
      ) : (
        <>
          <Card padding="md" className="space-y-3">
            <h2 className="text-base font-medium text-slate-800">{t('portalPending')}</h2>
            {pending.length === 0 ? (
              <p className="text-sm text-slate-500">{t('portalPendingEmpty')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {pending.map((p) => {
                  const days = daysWaiting(p.receivedAt, now);
                  return (
                    <li key={p.id} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900">{p.carrier}</p>
                        {p.description && <p className="text-sm text-slate-600">{p.description}</p>}
                        <p className="text-xs text-slate-500 tabular-nums">{t('receivedOn', { date: formatDateTime(p.receivedAt) })}</p>
                        {p.photoPath && (
                          <a href={`/api/concierge/packages/${p.id}/photo`} target="_blank" rel="noopener noreferrer" className="text-xs text-brand-600 hover:underline">{t('viewPhoto')}</a>
                        )}
                      </div>
                      <DaysWaitingBadge days={days} label={t('daysWaiting', { days })} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card padding="md" className="space-y-3">
            <h2 className="text-base font-medium text-slate-800">{t('portalCollected')}</h2>
            {collected.length === 0 ? (
              <p className="text-sm text-slate-500">{t('portalCollectedEmpty')}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {collected.map((p) => (
                  <li key={p.id} className="py-3">
                    <p className="text-sm font-medium text-slate-900">{p.carrier}</p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {t('collectedOn', { date: p.pickedUpAt ? formatDateTime(p.pickedUpAt) : '—', name: p.pickedUpBy ?? '—' })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
