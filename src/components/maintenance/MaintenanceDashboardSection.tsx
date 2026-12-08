import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { MaintenanceIndicators } from '@/lib/maintenance/queries';
import { MaintenanceIndicatorCards } from './MaintenanceIndicatorCards';

export async function MaintenanceDashboardSection({ indicators }: { indicators: MaintenanceIndicators }) {
  const t = await getTranslations('maintenance');
  return (
    <section aria-labelledby="maintenance-indicators" className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 id="maintenance-indicators" className="text-sm font-semibold text-slate-700">{t('title')}</h2>
        <Link href="/dashboard/maintenance" className="text-xs font-medium text-slate-500 hover:underline">{t('viewAll')}</Link>
      </div>
      <MaintenanceIndicatorCards indicators={indicators} />
    </section>
  );
}
