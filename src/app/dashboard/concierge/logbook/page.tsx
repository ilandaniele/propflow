import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { canStaffWrite, requireStaff, type AuthContext } from '@/lib/auth/guards';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { limaToday } from '@/lib/document-expirations/status';
import { listLogEntries, listPropertyOptions } from '@/lib/concierge/queries';
import { LogFilterSchema, SHIFTS } from '@/lib/concierge/schemas';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { LogEntryForm } from './LogEntryForm';

const fieldClass = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500';

export default async function ConciergeLogbookPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  let ctx: AuthContext;
  try {
    ctx = await requireStaff('operations', 'read');
  } catch {
    redirect('/login');
  }
  const canWrite = canStaffWrite(ctx, 'operations');
  const t = await getTranslations('concierge');
  const filter = LogFilterSchema.parse(await searchParams);
  const [entries, properties] = await Promise.all([
    listLogEntries(ctx.orgId, filter),
    canWrite ? listPropertyOptions(ctx.orgId) : Promise.resolve([]),
  ]);
  const filtered = Boolean(filter.from || filter.to || filter.shift);

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">{t('logbookTitle')}</h1>
        <Link href="/dashboard/concierge" className="text-sm font-medium text-brand-600 hover:underline">{t('backToPackages')}</Link>
      </div>

      {canWrite && (
        <Card padding="md">
          <h2 className="text-base font-medium text-slate-800 mb-4">{t('newLogEntry')}</h2>
          <LogEntryForm properties={properties} today={limaToday()} />
        </Card>
      )}

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label={t('filterLabel')}>
        <label className="space-y-1 text-sm font-medium text-slate-700">
          <span className="block">{t('filterFrom')}</span>
          <input type="date" name="from" defaultValue={filter.from ?? ''} className={fieldClass} />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-700">
          <span className="block">{t('filterTo')}</span>
          <input type="date" name="to" defaultValue={filter.to ?? ''} className={fieldClass} />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-700">
          <span className="block">{t('shiftLabel')}</span>
          <select name="shift" defaultValue={filter.shift ?? ''} className={fieldClass}>
            <option value="">{t('allShifts')}</option>
            {SHIFTS.map((s) => <option key={s} value={s}>{t(`shift.${s}`)}</option>)}
          </select>
        </label>
        <Button type="submit" variant="secondary">{t('applyFilter')}</Button>
        {filtered && <Link href="/dashboard/concierge/logbook" className="text-sm text-slate-600 hover:underline py-2">{t('clearFilter')}</Link>}
      </form>

      {entries.length === 0 ? (
        <EmptyState
          title={filtered ? t('logNoMatchTitle') : t('logEmptyTitle')}
          description={filtered ? t('logNoMatchDesc') : t('logEmptyDesc')}
        />
      ) : (
        <ul className="space-y-3">
          {entries.map((e) => (
            <li key={e.id} className="rounded-lg border border-slate-100 bg-white p-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <span className="font-medium text-slate-900 tabular-nums">{formatDate(e.entryDate)}</span>
                <span className="text-slate-700">{t(`shift.${e.shift}`)}</span>
                {e.propertyName && <span className="text-slate-500">{e.propertyName}</span>}
                <span className="ml-auto text-xs text-slate-500">{e.authorName ?? '—'} · {formatDateTime(e.createdAt)}</span>
              </div>
              <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{e.body}</p>
              {e.attachmentName && (
                <a href={`/api/concierge/log/${e.id}/attachment`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-brand-600 hover:underline">
                  {t('attachmentLink', { name: e.attachmentName })}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
