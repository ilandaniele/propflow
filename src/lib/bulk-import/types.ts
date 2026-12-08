import type { z } from 'zod';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';

export const BULK_IMPORT_MAX_BYTES = 1024 * 1024;
export const BULK_IMPORT_MAX_ROWS = 250;

export const BULK_IMPORT_ENTITIES = [
  'properties',
  'units',
  'additional-charges',
  'service-payments',
  'payables',
] as const;
export type BulkImportEntity = (typeof BULK_IMPORT_ENTITIES)[number];

export type IssueCode = 'invalid' | 'not_found' | 'duplicate';
export interface RowIssue {
  field: string;
  code: IssueCode;
}

export type RowAction = 'create' | 'update' | 'error';

export interface PlannedRow {
  rowNumber: number;
  label: string;
  action: RowAction;
  issues: RowIssue[];
}

export interface ImportSummary {
  created: number;
  updated: number;
  failed: number;
}

export type RowDecision =
  | { issues: RowIssue[] }
  | { key: string; action: 'create' | 'update'; id?: string; values: Record<string, unknown> };

export type ImportTable = SQLiteTable & { id: SQLiteColumn; orgId: SQLiteColumn };

export interface EntityDefinition<Row> {
  columns: readonly string[];
  requiredColumns: readonly string[];
  example: Record<string, string>;
  schema: z.ZodType<Row>;
  table: ImportTable;
  updateColumns: readonly string[];
  plan(rows: Row[], orgId: string): Promise<RowDecision[]>;
}
