import { getTranslations } from 'next-intl/server';
import { Badge } from '@/components/ui/Badge';
import { formatDateTime } from '@/lib/format-date';
import { formatWeight } from '@/lib/assemblies/tally';
import type { AssemblySummary } from '@/lib/assemblies/summary';

export async function AssemblyHeader({ assembly }: { assembly: AssemblySummary }) {
  const t = await getTranslations('assemblies');
  const statusLabels = { scheduled: t('statusScheduled'), open: t('statusOpen'), closed: t('statusClosed') };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium text-slate-900">{assembly.title}</h2>
        <Badge variant={assembly.status === 'open' ? 'success' : 'default'}>{statusLabels[assembly.status]}</Badge>
      </div>
      <p className="text-xs text-slate-500">
        {assembly.propertyName} · {formatDateTime(assembly.scheduledAt)}
      </p>
      <p className={`text-xs ${assembly.quorum.reached ? 'text-emerald-700' : 'text-slate-500'}`}>
        {t('quorumSummary', {
          percent: assembly.quorum.percent,
          required: assembly.quorumPercent,
          attended: formatWeight(assembly.attendedWeight),
          total: formatWeight(assembly.totalWeight),
        })}
        {' · '}
        {assembly.quorum.reached ? t('quorumReached') : t('quorumNotReached')}
      </p>
      {assembly.meetingUrl && assembly.status !== 'closed' && (
        <a href={assembly.meetingUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-medium text-brand-700 hover:underline">
          {t('joinMeeting')}
        </a>
      )}
    </div>
  );
}
