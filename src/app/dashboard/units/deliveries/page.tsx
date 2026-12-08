import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { MarkDeveloperForm, UnmarkDeveloperButton } from '@/components/unit-transfers/DeveloperFlagForms';
import { formatDate } from '@/lib/format-date';
import { listDeliveredUnits, listPendingDeliveries, listTenantsWithDeveloperFlag } from '@/lib/unit-transfers/queries';
import { groupByDeveloper } from '@/lib/unit-transfers/report';

export const metadata: Metadata = { title: 'Unit deliveries' };

const unitLink = 'text-sm font-medium text-blue-600 hover:underline';

export default async function UnitDeliveriesPage() {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }

  const t = await getTranslations('unitTransfers.deliveries');
  const [tenantRows, pending, delivered] = await Promise.all([
    listTenantsWithDeveloperFlag(ctx.orgId),
    listPendingDeliveries(ctx.orgId),
    listDeliveredUnits(ctx.orgId),
  ]);
  const developers = tenantRows.filter((tenant) => tenant.isDeveloper);
  const others = tenantRows.filter((tenant) => !tenant.isDeveloper);
  const groups = groupByDeveloper(developers, pending, delivered);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
        <p className="mt-1 text-sm text-slate-500">{t('subtitle')}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t('markTitle')}</CardTitle>
        </CardHeader>
        <MarkDeveloperForm tenants={others} />
      </Card>

      {groups.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        groups.map((group) => (
          <Card key={group.id}>
            <CardHeader>
              <CardTitle>{group.name}</CardTitle>
              <UnmarkDeveloperButton tenantId={group.id} />
            </CardHeader>
            <div className="grid gap-6 md:grid-cols-2">
              <section>
                <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('pending', { count: group.pending.length })}</h2>
                {group.pending.length === 0 ? (
                  <p className="text-sm text-slate-400">{t('none')}</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {group.pending.map((row) => (
                      <li key={row.unitId} className="flex items-center justify-between gap-2 py-2">
                        <Link href={`/dashboard/units/${row.unitId}`} className={unitLink}>{row.propertyName} · {row.unitLabel}</Link>
                        <span className="text-xs text-slate-500 tabular-nums">{t('since', { date: formatDate(row.since) })}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h2 className="mb-2 text-sm font-semibold text-slate-700">{t('delivered', { count: group.delivered.length })}</h2>
                {group.delivered.length === 0 ? (
                  <p className="text-sm text-slate-400">{t('none')}</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {group.delivered.map((row) => (
                      <li key={row.id} className="flex items-center justify-between gap-2 py-2">
                        <div>
                          <Link href={`/dashboard/units/${row.unitId}`} className={unitLink}>{row.propertyName} · {row.unitLabel}</Link>
                          <p className="text-xs text-slate-500">{row.ownerName}</p>
                        </div>
                        <span className="text-xs text-slate-500 tabular-nums">{formatDate(row.deliveryDate)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
