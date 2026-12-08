import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { MaintenanceIndicators } from '@/lib/maintenance/queries';

const ITEMS = [
  { key: 'open', href: '/dashboard/maintenance?status=pending', tone: 'text-slate-900' },
  { key: 'inProgress', href: '/dashboard/maintenance?status=in_progress', tone: 'text-slate-900' },
  { key: 'preventiveOverdue', href: '/dashboard/maintenance?kind=preventive', tone: 'text-red-600' },
  { key: 'resolvedLast30', href: '/dashboard/maintenance?status=solved', tone: 'text-emerald-700' },
] as const;

const CARD_CLASS = 'bg-white rounded-xl border border-slate-200 p-4 hover:border-slate-300 transition-colors';

export async function MaintenanceIndicatorCards({ indicators }: { indicators: MaintenanceIndicators }) {
  const t = await getTranslations('maintenance.indicators');
  const { avgResolutionDays } = indicators;
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      {ITEMS.map(({ key, href, tone }) => (
        <Link key={key} href={href} className={CARD_CLASS}>
          <p className="text-xs font-medium text-slate-500">{t(key)}</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${indicators[key] > 0 ? tone : 'text-slate-400'}`}>{indicators[key]}</p>
        </Link>
      ))}
      <Link href="/dashboard/maintenance?status=solved" className={CARD_CLASS}>
        <p className="text-xs font-medium text-slate-500">{t('avgResolution')}</p>
        <p className={`mt-1 text-2xl font-semibold tabular-nums ${avgResolutionDays === null ? 'text-slate-400' : 'text-slate-900'}`}>
          {avgResolutionDays === null ? '—' : t('days', { days: avgResolutionDays })}
        </p>
      </Link>
    </div>
  );
}
