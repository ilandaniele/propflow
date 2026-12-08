export const MATCH_WINDOW_DAYS = 10;
const DAY_MS = 86_400_000;
const MIN_TOKEN = 3;
const MIN_AUTO_REFERENCE = 4;
const EXACT_REFERENCE_EVIDENCE = 3;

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

function windowCandidates<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T[] {
  return amountCandidates(line, candidates).filter((candidate) => daysApart(line.postedOn, candidate.paidAt) <= MATCH_WINDOW_DAYS);
}

function rankCandidates<T extends MatchCandidate>(line: MatchLine, candidates: T[]) {
  return windowCandidates(line, candidates)
    .map((candidate) => ({ candidate, score: matchScore(line, candidate), distance: daysApart(line.postedOn, candidate.paidAt) }))
    .sort((a, b) => b.score - a.score || a.distance - b.distance);
}

export function suggestMatch<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T | null {
  return rankCandidates(line, candidates)[0]?.candidate ?? null;
}

const words = (value: string) => fold(value).split(/[^a-z0-9]+/).filter((word) => word.length >= MIN_TOKEN);

/** Auto-approval evidence: tenant name words in the line description, or the tenant reference equal to the line's own reference. */
export function evidenceScore(line: MatchLine, candidate: MatchCandidate): number {
  const descriptionWords = new Set(words(line.description));
  const nameHits = words(candidate.tenantName ?? '').filter((word) => descriptionWords.has(word)).length;
  const reference = fold(candidate.reference ?? '').trim();
  const referenceHit = reference.length >= MIN_AUTO_REFERENCE && reference === fold(line.reference ?? '').trim() ? EXACT_REFERENCE_EVIDENCE : 0;
  return nameHits + referenceHit;
}

function confidentMatch<T extends MatchCandidate>(line: MatchLine, candidates: T[]): T | null {
  const [best, next] = windowCandidates(line, candidates)
    .map((candidate) => ({ candidate, score: evidenceScore(line, candidate) }))
    .sort((a, b) => b.score - a.score);
  return best && best.score > 0 && (!next || best.score > next.score) ? best.candidate : null;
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
