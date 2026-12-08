export const MATCH_WINDOW_DAYS = 10;
const DAY_MS = 86_400_000;
const MIN_TOKEN = 3;

export type MatchLine = { postedOn: string; description: string; reference: string | null; amount: string };
export type MatchCandidate = { id: string; amount: string; paidAt: string; tenantName: string | null; reference: string | null };

const cents = (amount: string) => Math.round(Number(amount) * 100);
const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

export function sameAmount(line: MatchLine, candidate: MatchCandidate): boolean {
  return cents(line.amount) === cents(candidate.amount);
}

export function matchScore(line: MatchLine, candidate: MatchCandidate): number {
  const haystack = fold(`${line.description} ${line.reference ?? ''}`);
  const referenceHit = candidate.reference && candidate.reference.length >= MIN_TOKEN && haystack.includes(fold(candidate.reference)) ? 3 : 0;
  const nameHits = fold(candidate.tenantName ?? '')
    .split(/\s+/)
    .filter((token) => token.length >= MIN_TOKEN && haystack.includes(token)).length;
  return referenceHit + nameHits;
}

export function amountCandidates<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T[] {
  return candidates.filter((candidate) => sameAmount(line, candidate));
}

function rankCandidates<T extends MatchCandidate>(line: MatchLine, candidates: T[]) {
  return amountCandidates(line, candidates)
    .filter((candidate) => daysApart(line.postedOn, candidate.paidAt) <= MATCH_WINDOW_DAYS)
    .map((candidate) => ({ candidate, score: matchScore(line, candidate), distance: daysApart(line.postedOn, candidate.paidAt) }))
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
}

export function suggestMatch<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T | null {
  return rankCandidates(line, candidates)[0]?.candidate ?? null;
}

function confidentMatch<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T | null {
  const [best, next] = rankCandidates(line, candidates);
  return best && (!next || best.score > next.score) ? best.candidate : null;
}

export type AutoMatch = { lineId: string; paymentId: string };

export function autoMatches(lines: (MatchLine & { id: string })[], candidates: MatchCandidate[]): AutoMatch[] {
  const picks = lines.flatMap((line) => {
    const candidate = confidentMatch(line, candidates);
    return candidate ? [{ lineId: line.id, paymentId: candidate.id }] : [];
  });
  const uses = new Map<string, number>();
  for (const pick of picks) uses.set(pick.paymentId, (uses.get(pick.paymentId) ?? 0) + 1);
  return picks.filter((pick) => uses.get(pick.paymentId) === 1);
}
