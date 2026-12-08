import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { canStaffWrite, requireStaff } from '@/lib/auth/guards';
import { listMaintenanceOrders, maintenanceIndicators } from '@/lib/maintenance/queries';
import { MaintenanceFilterSchema, type MaintenanceFilter } from '@/lib/schemas/maintenance';
import { MAINTENANCE_STATUSES } from '@/lib/maintenance/status';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { MaintenanceIndicatorCards } from '@/components/maintenance/MaintenanceIndicatorCards';
import { MaintenanceTable } from '@/components/maintenance/MaintenanceTable';
import { GenerateOrdersButton } from './GenerateOrdersButton';

export const metadata: Metadata = { title: 'Maintenance' };

function filterHref(filter: MaintenanceFilter) {
  const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => Boolean(entry[1])));
  const query = params.toString();
  return query ? `/dashboard/maintenance?${query}` : '/dashboard/maintenance';
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={`rounded-full px-3 py-1 text-xs font-medium border ${active ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'}`}
    >
      {children}
    </Link>
  );
}

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  let ctx;
  try { ctx = await requireStaff('operations', 'read'); } catch { redirect('/login'); }

  const t = await getTranslations('maintenance');
  const filter = MaintenanceFilterSchema.parse(await searchParams);
  const canWrite = canStaffWrite(ctx, 'operations');
  const [rows, indicators] = await Promise.all([
    listMaintenanceOrders(ctx.orgId, filter),
    maintenanceIndicators(ctx.orgId, new Date()),
  ]);

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
          <p className="text-sm text-slate-500 mt-1">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link href="/dashboard/assets/plan" className="font-medium text-slate-700 hover:underline">{t('planLink')}</Link>
          <Link href="/dashboard/incidents/stats" className="font-medium text-slate-700 hover:underline">{t('statsLink')}</Link>
          {canWrite && <GenerateOrdersButton />}
          {canWrite && (
            <Link href="/dashboard/maintenance/new" className="inline-flex h-9 items-center rounded-lg bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800">
              {t('newRequest')}
            </Link>
          )}
        </div>
      </div>

      <MaintenanceIndicatorCards indicators={indicators} />

      <nav aria-label={t('filters.label')} className="flex flex-wrap gap-2">
        <FilterLink href={filterHref({ kind: filter.kind })} active={!filter.status}>{t('filters.all')}</FilterLink>
        {MAINTENANCE_STATUSES.map((status) => (
          <FilterLink key={status} href={filterHref({ ...filter, status })} active={filter.status === status}>{t(`status.${status}`)}</FilterLink>
        ))}
        <span className="mx-1 w-px bg-slate-200" aria-hidden="true" />
        <FilterLink href={filterHref({ status: filter.status })} active={!filter.kind}>{t('filters.allKinds')}</FilterLink>
        {(['corrective', 'preventive'] as const).map((kind) => (
          <FilterLink key={kind} href={filterHref({ ...filter, kind })} active={filter.kind === kind}>{t(`kinds.${kind}`)}</FilterLink>
        ))}
      </nav>

      {rows.length === 0
        ? <Card><EmptyState title={t('emptyTitle')} description={t('emptyDesc')} /></Card>
        : <MaintenanceTable rows={rows} canWrite={canWrite} />}
    </div>
  );
}
