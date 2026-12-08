import type { Metadata } from 'next';
import { requireUser } from '@/lib/auth/guards';
import { canAccess } from '@/lib/auth/permissions';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui/Card';
import { computeOccupancyRate } from '@/lib/finance/kpis';
import { EmptyState } from '@/components/ui/EmptyState';
import Link from 'next/link';
import { entityLabel } from '@/lib/dashboard/health';
import { getDashboardKpis } from '@/lib/dashboard/queries';
import { resolveRentCollectedFilter } from '@/lib/dashboard/rent-collected';
import { ExpiringDocumentsBanner } from '@/components/document-expirations/ExpiringDocumentsBanner';
import { ExpiringPoliciesBanner } from '@/components/insurance/ExpiringPoliciesBanner';
import { maintenanceIndicators } from '@/lib/maintenance/queries';
import { MaintenanceDashboardSection } from '@/components/maintenance/MaintenanceDashboardSection';
import { FinanceIndicatorsSection } from '@/components/dashboard/FinanceIndicatorsSection';
import { KpiCard } from '@/components/dashboard/KpiCard';

export const metadata: Metadata = { title: 'Dashboard' };

type SearchParams = Record<string, string | string[] | undefined>;

async function loadFinance(orgId: string, params: SearchParams, now: Date) {
  const { filter, properties, showUnits } = await resolveRentCollectedFilter(orgId, params, now);
  const kpis = await getDashboardKpis(orgId, now, filter);
  return { filter, properties, showUnits, kpis };
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  let ctx;
  try { ctx = await requireUser(); } catch { redirect('/login'); }
  if (ctx.role !== 'admin') redirect('/login');

  const isFullAdmin = ctx.staffRole === null;
  const showFinance = canAccess(ctx.staffRole, 'finance', 'read');
  const showMaintenance = canAccess(ctx.staffRole, 'operations', 'read');
  const now = new Date();

  const [t, params] = await Promise.all([getTranslations('adminDashboard'), searchParams]);
  const [finance, maintenance] = await Promise.all([
    showFinance ? loadFinance(ctx.orgId, params, now) : null,
    showMaintenance ? maintenanceIndicators(ctx.orgId, now) : null,
  ]);

  if (!finance) {
    return (
      <div className="space-y-6 max-w-5xl">
        <DashboardHeader title={t('title')} subtitle={t('subtitle')} />
        {maintenance && <MaintenanceDashboardSection indicators={maintenance} />}
      </div>
    );
  }

  const { kpis, filter: rentFilter, properties, showUnits } = finance;
  const financeSection = (
    <FinanceIndicatorsSection orgId={ctx.orgId} kpis={kpis} filter={rentFilter} properties={properties} showUnits={showUnits} linkAdminPages={isFullAdmin} />
  );

  if (!isFullAdmin) {
    return (
      <div className="space-y-6 max-w-5xl">
        <DashboardHeader title={t('title')} subtitle={t('subtitle')} />
        {financeSection}
        {maintenance && <MaintenanceDashboardSection indicators={maintenance} />}
      </div>
    );
  }

  // Entity health — derived from counts
  type EntityName = 'tenants' | 'properties' | 'payments' | 'contracts';
  const entityHealthMap: Record<EntityName, number> = kpis.entityCounts;
  // Only flag a "data not loading" anomaly when SOME entities have data but others
  // are empty — a partial/failed load. A brand-new org where everything is 0 is
  // simply empty (handled by the friendly empty state below), not an error, so we
  // must not show the scary DATABASE_URL/connection diagnostic to new users.
  const anyEntityHasData = Object.values(entityHealthMap).some((count) => count > 0);
  const unhealthyEntities = anyEntityHasData
    ? (Object.entries(entityHealthMap) as Array<[EntityName, number]>)
        .filter(([, count]) => count === 0)
        .map(([entity]) => ({ entity, count: 0, error: null }))
    : [];

  const { totalUnits, occupiedUnits, avgFeedback, pendingStatements } = kpis;
  const occupancyRate = computeOccupancyRate(occupiedUnits, totalUnits);

  const totalAdditionalCharges = kpis.additionalChargesTotal;
  const contractTypeData = kpis.contractTypes;
  const contractTypeTotal = contractTypeData.reduce((s, r) => s + r.count, 0);

  const hasData = totalUnits > 0;

  return (
    <div className="space-y-6 max-w-5xl">
      <DashboardHeader title={t('title')} subtitle={t('subtitle')} />

      {/* Diagnostic banner */}
      {unhealthyEntities.length > 0 && (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-5 py-4 text-sm text-amber-900">
          <p className="font-semibold mb-1">⚠ {t('diagnosticTitle')}</p>
          <p className="mb-1">
            {t('diagnosticCheck')}{' '}
            {unhealthyEntities.map((e) => entityLabel(e.entity as never)).join(', ')}.
          </p>
          <p className="text-amber-800">{t('diagnosticCause')}</p>
        </div>
      )}

      <ExpiringDocumentsBanner orgId={ctx.orgId} />
      <ExpiringPoliciesBanner orgId={ctx.orgId} />

      {!hasData ? (
        <Card>
          <EmptyState
            icon={
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
              </svg>
            }
            title={t('emptyTitle')}
            description={t('emptyDesc')}
            action={{ label: t('emptyAction'), href: '/dashboard/properties' }}
          />
        </Card>
      ) : (
        <>
          {financeSection}
          {maintenance && <MaintenanceDashboardSection indicators={maintenance} />}

          <section aria-labelledby="general-indicators" className="space-y-3">
            <h2 id="general-indicators" className="text-sm font-semibold text-slate-700">{t('sections.general')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <KpiCard title={t('kpis.occupancy')} value={`${occupancyRate}%`} sub={t('kpis.occupancySub', { occupied: occupiedUnits, total: totalUnits })} color="text-green-600"
              icon={<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>}
            />
            <KpiCard title={t('kpis.openIncidents')} value={String(kpis.openIncidents)} sub={t('kpis.openIncidentsSub')} color={kpis.openIncidents > 0 ? 'text-amber-600' : 'text-slate-600'}
              icon={<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/></svg>}
            />
            </div>
          </section>

          {/* Row 4 — Contract Analytics */}
          <div>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">Contratos por tipo</h2>
            <div className="grid grid-cols-1 gap-4">
              <article className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-4">Tipo de contrato (activos)</p>
                <div className="space-y-2">
                  {contractTypeData.map(({ contractType, count }) => {
                    const pct = contractTypeTotal > 0 ? Math.round((count / contractTypeTotal) * 100) : 0;
                    const colors: Record<string, string> = {
                      'Nuevo ingreso': 'bg-green-500',
                      'Renovación': 'bg-blue-500',
                      'Traslado': 'bg-amber-500',
                      'Reingreso': 'bg-purple-500',
                    };
                    const color = colors[contractType] ?? 'bg-slate-400';
                    return (
                      <div key={contractType} className="flex items-center gap-3">
                        <span className="text-xs text-slate-600 w-28 shrink-0">{contractType}</span>
                        <div className="flex-1 bg-slate-100 rounded-full h-2">
                          <div className={`${color} h-2 rounded-full`} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs font-semibold text-slate-700 w-8 text-right">{count}</span>
                      </div>
                    );
                  })}
                </div>
              </article>
            </div>
          </div>

          {/* Row 3 — Billing KPIs */}
          <div>
            <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">{t('kpis.additionalChargesTitle')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <article className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">{t('kpis.totalAdditionalCharges')}</p>
                <p className="text-2xl font-bold text-slate-900">S/ {totalAdditionalCharges.toLocaleString('es-PE', { minimumFractionDigits: 2 })}</p>
                <p className="text-xs text-slate-400 mt-1">{t('kpis.totalAdditionalChargesSub')}</p>
              </article>
              <article className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">{t('kpis.pendingStatements')}</p>
                <p className={`text-2xl font-bold ${pendingStatements > 0 ? 'text-amber-600' : 'text-slate-900'}`}>{pendingStatements}</p>
                <p className="text-xs text-slate-400 mt-1">{t('kpis.pendingStatementsSub')}</p>
              </article>
              <article className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-2">{t('kpis.avgFeedback')}</p>
                <p className="text-2xl font-bold text-slate-900">{avgFeedback !== null ? `${avgFeedback.toFixed(1)} / 5` : '—'}</p>
                <p className="text-xs text-slate-400 mt-1">{t('kpis.avgFeedbackSub')}</p>
              </article>
            </div>
          </div>
        </>
      )}

      {/* Quick actions */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <QuickAction href="/dashboard/tenants" label={t('quickActions.tenants')} description={t('quickActions.tenantsSub')} />
        <QuickAction href="/dashboard/payments" label={t('quickActions.payments')} description={t('quickActions.paymentsSub')} />
        <QuickAction href="/dashboard/incidents" label={t('quickActions.incidents')} description={t('quickActions.incidentsSub')} />
        <QuickAction href="/dashboard/account-statements" label={t('quickActions.statements')} description={t('quickActions.statementsSub')} />
        <QuickAction href="/dashboard/tenant-feedback" label={t('quickActions.feedback')} description={t('quickActions.feedbackSub')} />
      </div>
    </div>
  );
}

function DashboardHeader({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div>
      <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
      <p className="text-sm text-slate-500 mt-1">{subtitle}</p>
    </div>
  );
}

function QuickAction({ href, label, description }: { href: string; label: string; description: string }) {
  return (
    <Link href={href} className="group block bg-white rounded-xl border border-slate-200 p-5 hover:border-brand-300 hover:shadow-md transition-all duration-150">
      <p className="font-semibold text-slate-900 text-sm mb-1 group-hover:text-brand-700 transition-colors">{label}</p>
      <p className="text-xs text-slate-500">{description}</p>
    </Link>
  );
}
