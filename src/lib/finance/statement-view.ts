import type { StatementView } from '@/lib/schemas/statement';

export interface StatementViewRow {
  unitId: string | null;
  unitLabel: string | null;
  propertyName: string | null;
}

export interface StatementGroup<T> {
  key: string;
  /** null for the single header-less group of the tenant view. */
  label: string | null;
  rows: T[];
}

const TENANT_VIEW_KEY = 'all';
const NO_UNIT_KEY = 'no-unit';

export function unitDisplayLabel(row: StatementViewRow): string | null {
  const parts = [row.propertyName, row.unitLabel].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Tenant view keeps the flat list; unit view groups by `contracts.unit_id`, groups sorted by label. */
export function groupStatements<T extends StatementViewRow>(rows: T[], view: StatementView, noUnitLabel: string): StatementGroup<T>[] {
  if (view === 'tenant') return [{ key: TENANT_VIEW_KEY, label: null, rows }];

  const groups = new Map<string, StatementGroup<T>>();
  for (const row of rows) {
    const key = row.unitId ?? NO_UNIT_KEY;
    const group = groups.get(key) ?? { key, label: unitDisplayLabel(row) ?? noUnitLabel, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''));
}
