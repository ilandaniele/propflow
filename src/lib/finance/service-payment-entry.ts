export const SERVICE_TYPES = ['agua', 'luz', 'gas', 'internet', 'otro'] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

export interface ServiceMonthEntry {
  amount: number | null;
  eecc: string | null;
  receipt_url: string | null;
  paid_on?: string;
}

export type MonthlyData = Record<string, ServiceMonthEntry>;

export type MergeOutcome = { status: 'conflict' } | { status: 'ok'; monthlyData: MonthlyData };

export function addMonthEntry(
  current: MonthlyData | null,
  period: string,
  entry: { amount: number; paidOn: string },
): MergeOutcome {
  const existing = current?.[period];
  if (existing && existing.amount !== null && existing.amount !== undefined) return { status: 'conflict' };
  return {
    status: 'ok',
    monthlyData: {
      ...current,
      [period]: { amount: entry.amount, eecc: existing?.eecc ?? null, receipt_url: existing?.receipt_url ?? null, paid_on: entry.paidOn },
    },
  };
}
