import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { asBatch, chunk } from '@/lib/db/batch';
import type { CsvRow } from './csv';
import type { EntityDefinition, ImportSummary, PlannedRow, RowIssue } from './types';

const D1_MAX_BOUND_PARAMS = 100;
const FIRST_DATA_LINE = 2;

export interface PendingWrite {
  id: string;
  values: Record<string, unknown>;
}

export interface ImportPlan {
  rows: PlannedRow[];
  writes: PendingWrite[];
  summary: ImportSummary;
}

function zodIssues(error: z.ZodError): RowIssue[] {
  const fields = new Set(error.issues.map((issue) => String(issue.path[0] ?? 'row')));
  return [...fields].map((field) => ({ field, code: 'invalid' }));
}

export function summarize(rows: PlannedRow[]): ImportSummary {
  return {
    created: rows.filter((row) => row.action === 'create').length,
    updated: rows.filter((row) => row.action === 'update').length,
    failed:  rows.filter((row) => row.action === 'error').length,
  };
}

export async function planImport<Row>(
  definition: EntityDefinition<Row>,
  rawRows: CsvRow[],
  orgId: string,
): Promise<ImportPlan> {
  const parsed = rawRows.map((raw) => definition.schema.safeParse(raw));
  const validRows = parsed.flatMap((result) => (result.success ? [result.data] : []));
  const decisions = await definition.plan(validRows, orgId);

  const seenKeys = new Set<string>();
  const writes: PendingWrite[] = [];
  let decisionIndex = 0;

  const rows = parsed.map((result, index): PlannedRow => {
    const base = { rowNumber: index + FIRST_DATA_LINE, label: rawRows[index][definition.columns[0]] ?? '' };
    if (!result.success) return { ...base, action: 'error', issues: zodIssues(result.error) };

    const decision = decisions[decisionIndex++];
    if ('issues' in decision) return { ...base, action: 'error', issues: decision.issues };
    if (seenKeys.has(decision.key)) {
      return { ...base, action: 'error', issues: [{ field: definition.columns[0], code: 'duplicate' }] };
    }
    seenKeys.add(decision.key);
    writes.push({ id: decision.id ?? crypto.randomUUID(), values: decision.values });
    return { ...base, action: decision.action, issues: [] };
  });

  return { rows, writes, summary: summarize(rows) };
}

/** Bound parameters per row: provided values plus columns whose default drizzle binds as a parameter. */
function paramsPerRow(records: Record<string, unknown>[], definition: EntityDefinition<unknown>): number {
  const columns = Object.entries(getTableColumns(definition.table));
  return Math.max(...records.map((record) =>
    columns.filter(([key, column]) => record[key] !== undefined || column.hasDefault).length));
}

/**
 * Writes every planned row in one atomic D1 batch of multi-row upserts.
 * Existing rows keep their value for any blank cell; the org check in `setWhere`
 * stops a forged id from touching another org's row.
 */
export async function commitImport<Row>(
  definition: EntityDefinition<Row>,
  writes: PendingWrite[],
  orgId: string,
): Promise<void> {
  const now = new Date();
  const byId = new Map(writes.map((write) => [write.id, { ...write.values, id: write.id, orgId, updatedAt: now }]));
  const records = [...byId.values()];
  if (records.length === 0) return;

  const table = definition.table;
  const columns = getTableColumns(table);
  const set: Record<string, SQL> = { updatedAt: sql`excluded.updated_at` };
  for (const key of definition.updateColumns) {
    const column = columns[key];
    set[key] = sql`coalesce(excluded.${sql.identifier(column.name)}, ${column})`;
  }

  const rowsPerStatement = Math.floor(D1_MAX_BOUND_PARAMS / paramsPerRow(records, definition as EntityDefinition<unknown>));
  const batch = asBatch(chunk(records, rowsPerStatement).map((part) =>
    db.insert(table).values(part as never).onConflictDoUpdate({
      target: table.id,
      set: set as never,
      setWhere: sql`${table.orgId} = excluded.org_id`,
    })));
  if (batch) await db.batch(batch);
}
