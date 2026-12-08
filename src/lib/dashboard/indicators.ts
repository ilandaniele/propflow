/** Share of tenants with an active contract who are overdue, as a whole percentage capped at 100. */
export function delinquencyRate(overdueTenants: number, activeTenants: number): number {
  if (activeTenants <= 0) return 0;
  return Math.min(100, Math.round((overdueTenants / activeTenants) * 100));
}

/** `sum / count` rounded to one decimal; null when there is nothing to average. */
export function averageOneDecimal(sum: number, count: number): number | null {
  return count === 0 ? null : Math.round((sum / count) * 10) / 10;
}
