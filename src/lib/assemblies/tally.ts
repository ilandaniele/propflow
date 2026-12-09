export const VOTE_CHOICES = ['yes', 'no', 'abstain'] as const;
export type VoteChoice = (typeof VOTE_CHOICES)[number];

export interface UnitCoefficient {
  id: string;
  coefficient: string | null;
}

export interface ItemTally {
  weights: Record<VoteChoice, number>;
  percents: Record<VoteChoice, number>;
  votedWeight: number;
  unitsVoted: number;
  approved: boolean;
}

function positiveNumber(value: string | null): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** Unit coefficient as voting weight; when no unit has one, every unit weighs the same. */
export function resolveUnitWeights(units: UnitCoefficient[]): Map<string, number> {
  const coefficients = units.map((unit) => positiveNumber(unit.coefficient));
  const anySet = coefficients.some((value) => value > 0);
  return new Map(units.map((unit, index) => [unit.id, anySet ? coefficients[index] : 1]));
}

export function sumWeights(weights: Map<string, number>, unitIds: Iterable<string>): number {
  let total = 0;
  for (const unitId of unitIds) total += weights.get(unitId) ?? 0;
  return total;
}

export function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 10_000) / 100 : 0;
}

export function formatWeight(value: number): string {
  return (Math.round(value * 10_000) / 10_000).toString();
}

export function computeQuorum(attendedWeight: number, totalWeight: number, requiredPercent: number) {
  const percent = percentOf(attendedWeight, totalWeight);
  return { percent, reached: totalWeight > 0 && percent >= requiredPercent };
}

/** Weighted tally: approved when weighted "yes" beats weighted "no" among the votes cast. */
export function tallyVotes(votes: { unitId: string; choice: VoteChoice }[], weights: Map<string, number>): ItemTally {
  const tally: Record<VoteChoice, number> = { yes: 0, no: 0, abstain: 0 };
  for (const vote of votes) tally[vote.choice] += weights.get(vote.unitId) ?? 0;
  const votedWeight = tally.yes + tally.no + tally.abstain;
  return {
    weights: tally,
    percents: { yes: percentOf(tally.yes, votedWeight), no: percentOf(tally.no, votedWeight), abstain: percentOf(tally.abstain, votedWeight) },
    votedWeight,
    unitsVoted: votes.length,
    approved: tally.yes > tally.no,
  };
}
