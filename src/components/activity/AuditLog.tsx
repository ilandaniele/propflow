import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui/Card';
import { ACTIVITY_MODULES, isActivityAction, isActivityModule } from '@/lib/activity/actions';
import type { AuditFilters } from '@/lib/activity/filters';
import type { listAuditActors, listAuditLog } from '@/lib/activity/queries';
import { formatDateTime } from '@/lib/format-date';

type Props = {
  basePath: string;
  data: Awaited<ReturnType<typeof listAuditLog>>;
  actors: Awaited<ReturnType<typeof listAuditActors>>;
  filters: AuditFilters;
  from?: string;
  to?: string;
};

const fieldClass = 'h-9 rounded border border-slate-300 px-2 text-sm';

function pageHref(basePath: string, filters: AuditFilters, from: string | undefined, to: string | undefined, page: number) {
  const query = new URLSearchParams();
  if (filters.actorId) query.set('actor', filters.actorId);
  if (filters.module) query.set('module', filters.module);
  if (from) query.set('from', from);
  if (to) query.set('to', to);
  query.set('page', String(page));
  return `${basePath}?${query.toString()}`;
}

export async function AuditLog({ basePath, data, actors, filters, from, to }: Props) {
  const t = await getTranslations('activity');
  const hasFilters = Boolean(filters.actorId || filters.module || from || to);

  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label htmlFor="actor" className="block text-sm font-medium text-slate-700">{t('audit.user')}</label>
          <select id="actor" name="actor" defaultValue={filters.actorId ?? ''} className={fieldClass}>
            <option value="">{t('audit.all')}</option>
            {actors.map((actor) => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="module" className="block text-sm font-medium text-slate-700">{t('audit.module')}</label>
          <select id="module" name="module" defaultValue={filters.module ?? ''} className={fieldClass}>
            <option value="">{t('audit.all')}</option>
            {ACTIVITY_MODULES.map((module) => <option key={module} value={module}>{t(`module.${module}`)}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="from" className="block text-sm font-medium text-slate-700">{t('audit.from')}</label>
          <input id="from" name="from" type="date" defaultValue={from ?? ''} className={fieldClass} />
        </div>
        <div className="space-y-1">
          <label htmlFor="to" className="block text-sm font-medium text-slate-700">{t('audit.to')}</label>
          <input id="to" name="to" type="date" defaultValue={to ?? ''} className={fieldClass} />
        </div>
        <button type="submit" className="h-9 rounded bg-slate-800 px-3 text-sm text-white">{t('audit.filter')}</button>
        {hasFilters && <a href={basePath} className="text-sm text-brand-600 hover:underline">{t('audit.clear')}</a>}
      </form>

      <Card padding="md">
        {data.events.length === 0 ? (
          <p className="text-sm text-slate-500">{t('audit.empty')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left">
                  <th className="py-2 pr-4 font-medium text-slate-600">{t('audit.date')}</th>
                  <th className="py-2 pr-4 font-medium text-slate-600">{t('audit.user')}</th>
                  <th className="py-2 pr-4 font-medium text-slate-600">{t('audit.module')}</th>
                  <th className="py-2 pr-4 font-medium text-slate-600">{t('audit.action')}</th>
                  <th className="py-2 font-medium text-slate-600">{t('audit.detail')}</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((event) => (
                  <tr key={event.id} className="border-b border-slate-50 align-top">
                    <td className="py-2 pr-4 whitespace-nowrap text-slate-500">
                      <time dateTime={event.createdAt.toISOString()}>{formatDateTime(event.createdAt)}</time>
                    </td>
                    <td className="py-2 pr-4 text-slate-900">{event.actorName ?? t('audit.unknownUser')}</td>
                    <td className="py-2 pr-4 text-slate-600">{isActivityModule(event.module) ? t(`module.${event.module}`) : event.module}</td>
                    <td className="py-2 pr-4 text-slate-900">{isActivityAction(event.action) ? t(`action.${event.action}`) : event.action}</td>
                    <td className="py-2 text-slate-500">{event.summary ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <nav className="flex items-center justify-between text-sm" aria-label={t('audit.page', { page: filters.page })}>
        {filters.page > 1
          ? <a href={pageHref(basePath, filters, from, to, filters.page - 1)} className="text-brand-600 hover:underline">{t('audit.prev')}</a>
          : <span />}
        <span className="text-slate-500">{t('audit.page', { page: filters.page })}</span>
        {data.hasNext
          ? <a href={pageHref(basePath, filters, from, to, filters.page + 1)} className="text-brand-600 hover:underline">{t('audit.next')}</a>
          : <span />}
      </nav>
    </div>
  );
}
