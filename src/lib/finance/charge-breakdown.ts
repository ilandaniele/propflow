export const RENT_CONCEPT = '__rent__';
export const MONTHS_PER_YEAR = 12;
export const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;

export type ChargeBreakdownCell = { concept: string; month: number; total: number };
export type ChargeBreakdownRow = { concept: string; months: number[]; total: number };
export type ChargeBreakdown = { rows: ChargeBreakdownRow[]; monthTotals: number[]; total: number };

const round2 = (value: number) => Math.round(value * 100) / 100;
const emptyMonths = () => Array.from({ length: MONTHS_PER_YEAR }, () => 0);
const sum = (values: number[]) => round2(values.reduce((acc, value) => acc + value, 0));

function compareConcepts(a: string, b: string) {
  if (a === RENT_CONCEPT || b === RENT_CONCEPT) return a === RENT_CONCEPT ? -1 : 1;
  return a.localeCompare(b, 'es');
}

export function buildChargeBreakdown(cells: ChargeBreakdownCell[]): ChargeBreakdown {
  const byConcept = new Map<string, number[]>();
  for (const { concept, month, total } of cells) {
    if (month < 1 || month > MONTHS_PER_YEAR) continue;
    const months = byConcept.get(concept) ?? emptyMonths();
    months[month - 1] = round2(months[month - 1] + total);
    byConcept.set(concept, months);
  }

  const rows = [...byConcept.entries()]
    .sort(([a], [b]) => compareConcepts(a, b))
    .map(([concept, months]) => ({ concept, months, total: sum(months) }));
  const monthTotals = emptyMonths().map((_, index) => sum(rows.map((row) => row.months[index])));
  return { rows, monthTotals, total: sum(monthTotals) };
}
