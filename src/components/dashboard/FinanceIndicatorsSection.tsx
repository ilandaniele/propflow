import { getTranslations } from 'next-intl/server';
import type { DashboardKpis } from '@/lib/dashboard/queries';
import { rentCollectedDetailHref, type OrgProperty, type RentCollectedFilter } from '@/lib/dashboard/rent-collected';
import { delinquencyRate } from '@/lib/dashboard/indicators';
import { formatMoney, BASE_CURRENCY } from '@/lib/finance/currency';
import { RentCollectedFilterForm } from '@/components/finance/RentCollectedFilterForm';
import { RentCollectedByUnit } from '@/components/finance/RentCollectedByUnit';
import { KpiCard } from './KpiCard';

const soles = (amount: number) => formatMoney(BASE_CURRENCY, amount);

const ICON_PROPS = {
  xmlns: 'http://www.w3.org/2000/svg', width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
} as const;

export async function FinanceIndicatorsSection({ orgId, kpis, filter, properties, showUnits, linkAdminPages }: {
  orgId: string;
  /** Payments and tenants pages are full-admin only; staff get plain cards. */
  linkAdminPages: boolean;
  kpis: DashboardKpis;
  filter: RentCollectedFilter;
  properties: OrgProperty[];
  showUnits: boolean;
}) {
  const t = await getTranslations('adminDashboard');
  const rate = delinquencyRate(kpis.overdueCount, kpis.activeTenants);
  const netProfit = kpis.mtdIncome - kpis.mtdExpenses;

  return (
    <section aria-labelledby="finance-indicators" className="space-y-3">
      <h2 id="finance-indicators" className="text-sm font-semibold text-slate-700">{t('sections.finance')}</h2>
      <RentCollectedFilterForm filter={filter} properties={properties} keepDetail={showUnits} />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard title={t('kpis.rentCollected')} value={soles(kpis.rentCollected)} sub={t('kpis.rentCollectedSub', { month: filter.month })} color="text-brand-600"
          href={rentCollectedDetailHref(filter)}
          icon={<svg {...ICON_PROPS}><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>}
        />
        <KpiCard title={t('kpis.delinquency')} value={`${rate}%`}
          sub={t('kpis.delinquencySub', { count: kpis.overdueCount, amount: soles(kpis.pastDue) })}
          color={kpis.overdueCount > 0 ? 'text-red-600' : 'text-slate-600'}
          href={linkAdminPages ? '/dashboard/tenants' : undefined}
          icon={<svg {...ICON_PROPS}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/></svg>}
        />
        <KpiCard title={t('kpis.pendingApproval')} value={String(kpis.pendingApprovalCount)}
          sub={t('kpis.pendingApprovalSub', { amount: soles(kpis.pendingApprovalAmount) })}
          color={kpis.pendingApprovalCount > 0 ? 'text-amber-600' : 'text-slate-600'}
          href={linkAdminPages ? '/dashboard/payments' : undefined}
          icon={<svg {...ICON_PROPS}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>}
        />
        <KpiCard title={t('kpis.trueNetProfit')} value={soles(netProfit)} sub={t('kpis.trueNetProfitSub')}
          color={netProfit < 0 ? 'text-red-600' : 'text-green-700'}
          icon={<svg {...ICON_PROPS}><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>}
        />
      </div>
      {showUnits && <RentCollectedByUnit orgId={orgId} filter={filter} />}
    </section>
  );
}
