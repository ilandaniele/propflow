import { getTranslations } from 'next-intl/server';
import { ResultBars } from '@/components/polls/ResultBars';
import { VOTE_CHOICES, formatWeight } from '@/lib/assemblies/tally';
import type { AssemblyAgendaItem } from '@/lib/assemblies/summary';

export async function AgendaResults({ item, index, highlightUnitId }: { item: AssemblyAgendaItem; index: number; highlightUnitId?: string }) {
  const t = await getTranslations('assemblies');
  const choiceLabels = { yes: t('choiceYes'), no: t('choiceNo'), abstain: t('choiceAbstain') };
  const highlighted = highlightUnitId ? item.votesByUnit[highlightUnitId] : undefined;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-slate-900">{index + 1}. {item.title}</h3>
        <span className={`text-xs ${item.tally.approved ? 'text-emerald-700' : 'text-slate-500'}`}>
          {item.tally.unitsVoted > 0 ? (item.tally.approved ? t('approved') : t('rejected')) : t('noVotesYet')}
          {' · '}
          {t('unitsVoted', { count: item.tally.unitsVoted })}
        </span>
      </div>
      <ResultBars
        items={VOTE_CHOICES.map((choice) => ({
          id: choice,
          label: choiceLabels[choice],
          percent: item.tally.percents[choice],
          detail: t('weightDetail', { weight: formatWeight(item.tally.weights[choice]) }),
          highlighted: highlighted === choice,
        }))}
      />
    </div>
  );
}
