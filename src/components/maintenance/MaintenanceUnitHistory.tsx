import { getTranslations } from 'next-intl/server';
import type { MaintenanceOrderRow } from '@/lib/maintenance/queries';
import { MaintenanceTable } from './MaintenanceTable';

export async function MaintenanceUnitHistory({ rows }: { rows: MaintenanceOrderRow[] }) {
  if (rows.length > 0) return <MaintenanceTable rows={rows} canWrite />;
  const t = await getTranslations('maintenance');
  return <p className="p-6 text-sm text-slate-500">{t('unitEmpty')}</p>;
}
