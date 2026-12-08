import Papa from 'papaparse';
import { BULK_IMPORT_MAX_ROWS } from './types';

export type CsvRow = Record<string, string>;

export type CsvParseResult =
  | { ok: true; rows: CsvRow[] }
  | { ok: false; code: 'EMPTY' | 'TOO_MANY_ROWS' }
  | { ok: false; code: 'MISSING_COLUMNS'; columns: string[] };

const normalizeHeader = (header: string) => header.trim().toLowerCase().replace(/\s+/g, '_');

export function parseImportCsv(text: string, requiredColumns: readonly string[]): CsvParseResult {
  const parsed = Papa.parse<CsvRow>(text.replace(/^﻿/, ''), {
    header: true,
    skipEmptyLines: 'greedy',
    comments: '#',
    transformHeader: normalizeHeader,
  });

  const headers = parsed.meta.fields ?? [];
  const missing = requiredColumns.filter((column) => !headers.includes(column));
  if (headers.length === 0 || parsed.data.length === 0) return { ok: false, code: 'EMPTY' };
  if (missing.length > 0) return { ok: false, code: 'MISSING_COLUMNS', columns: missing };
  if (parsed.data.length > BULK_IMPORT_MAX_ROWS) return { ok: false, code: 'TOO_MANY_ROWS' };
  return { ok: true, rows: parsed.data };
}

export function buildTemplateCsv(columns: readonly string[], example: Record<string, string>): string {
  const exampleLine = columns.map((column) => example[column] ?? '').join(',');
  return `${columns.join(',')}\n${exampleLine}\n`;
}
