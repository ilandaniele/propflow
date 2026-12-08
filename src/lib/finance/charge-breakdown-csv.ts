import { toCsvDocument } from '@/lib/csv/write';
import { RENT_CONCEPT, type ChargeBreakdown } from './charge-breakdown';

export type ChargeBreakdownLabels = { concept: string; rent: string; noConcept: string; total: string; months: string[] };

const money = (value: number) => value.toFixed(2);

export const conceptLabel = (concept: string, labels: Pick<ChargeBreakdownLabels, 'rent' | 'noConcept'>) =>
  concept === RENT_CONCEPT ? labels.rent : concept || labels.noConcept;

export function chargeBreakdownCsv(report: ChargeBreakdown, labels: ChargeBreakdownLabels) {
  const rows = report.rows.map((row) => [conceptLabel(row.concept, labels), ...row.months.map(money), money(row.total)]);
  rows.push([labels.total, ...report.monthTotals.map(money), money(report.total)]);
  return toCsvDocument([labels.concept, ...labels.months, labels.total], rows);
}
