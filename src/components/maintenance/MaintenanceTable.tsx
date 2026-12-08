import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Badge, PriorityPill } from '@/components/ui/Badge';
import type { MaintenanceOrderRow } from '@/lib/maintenance/queries';
import { formatDate } from '@/lib/format-date';
import { MaintenanceStatusControl } from './MaintenanceStatusControl';

const STATUS_VARIANT = { pending: 'pending', in_progress: 'info', solved: 'success' } as const;

export async function MaintenanceTable({ rows, canWrite }: { rows: MaintenanceOrderRow[]; canWrite: boolean }) {
  const t = await getTranslations('maintenance');
  const tRoot = await getTranslations();

  return (
    <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
      <table className="w-full text-sm" aria-label={t('title')}>
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500 uppercase tracking-wide">
            <th className="text-left px-4 py-3">{t('col.request')}</th>
            <th className="text-left px-4 py-3">{t('col.location')}</th>
            <th className="text-left px-4 py-3">{t('col.assignee')}</th>
            <th className="text-left px-4 py-3">{t('col.status')}</th>
            {canWrite && <th className="text-right px-4 py-3"><span className="sr-only">{t('col.actions')}</span></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => (
            <tr key={row.id} className="align-top">
              <td className="px-4 py-3">
                <Link href={`/dashboard/incidents/${row.id}`} className="font-medium text-slate-900 hover:underline">{row.title}</Link>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <Badge variant={row.dueOn ? 'active' : 'default'}>{t(row.dueOn ? 'kinds.preventive' : 'kinds.corrective')}</Badge>
                  <PriorityPill priority={row.priority} />
                  <span>{tRoot(`incidents.categories.${row.category}`)}</span>
                  <span>· {formatDate(row.createdAt)}</span>
                  {row.dueOn && <span>· {t('dueOn', { date: row.dueOn })}</span>}
                  {row.hasPhoto && <span>· {t('withPhoto')}</span>}
                </div>
              </td>
              <td className="px-4 py-3 text-slate-600">
                {row.unitLabel
                  ? <>{row.unitLabel}<span className="block text-xs text-slate-400">{row.propertyName}</span></>
                  : t('commonArea', { property: row.propertyName ?? '—' })}
              </td>
              <td className="px-4 py-3 text-slate-600">{row.assigneeName ?? <span className="text-slate-400">{t('unassigned')}</span>}</td>
              <td className="px-4 py-3">
                <Badge variant={STATUS_VARIANT[row.status as keyof typeof STATUS_VARIANT] ?? 'default'}>{t(`status.${row.status}`)}</Badge>
              </td>
              {canWrite && <td className="px-4 py-3"><MaintenanceStatusControl id={row.id} status={row.status} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
