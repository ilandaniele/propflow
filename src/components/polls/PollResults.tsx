import type { PollResult } from '@/lib/polls/results';
import { ResultBars } from './ResultBars';

export function PollResults({ poll, votesLabel }: { poll: PollResult; votesLabel: string }) {
  return (
    <ResultBars
      items={poll.options.map((option) => ({
        id: option.id,
        label: option.label,
        percent: option.percent,
        detail: `${option.votes} ${votesLabel}`,
        highlighted: option.id === poll.viewerOptionId,
      }))}
    />
  );
}
