import { describe, expect, it } from 'vitest';
import { buildTemplateCsv, parseImportCsv } from '@/lib/bulk-import/csv';
import { BULK_IMPORT_MAX_ROWS } from '@/lib/bulk-import/types';

describe('parseImportCsv', () => {
  it('normalizes headers, strips the BOM and skips comments and blank lines', () => {
    const result = parseImportCsv('﻿# comment\nName , City\nCasa A,Lima\n\n', ['name']);
    expect(result).toEqual({ ok: true, rows: [{ name: 'Casa A', city: 'Lima' }] });
  });

  it('accepts the semicolon delimiter Excel uses in Spanish locales', () => {
    const result = parseImportCsv('name;city\nCasa A;Lima\n', ['name']);
    expect(result).toEqual({ ok: true, rows: [{ name: 'Casa A', city: 'Lima' }] });
  });

  it('reports missing required columns', () => {
    expect(parseImportCsv('city\nLima\n', ['name'])).toEqual({ ok: false, code: 'MISSING_COLUMNS', columns: ['name'] });
  });

  it('rejects an empty file', () => {
    expect(parseImportCsv('name\n', ['name'])).toEqual({ ok: false, code: 'EMPTY' });
  });

  it('rejects files over the row limit', () => {
    const body = Array.from({ length: BULK_IMPORT_MAX_ROWS + 1 }, (_, i) => `Casa ${i}`).join('\n');
    expect(parseImportCsv(`name\n${body}\n`, ['name'])).toEqual({ ok: false, code: 'TOO_MANY_ROWS' });
  });
});

describe('buildTemplateCsv', () => {
  it('writes the header and an example row in column order', () => {
    expect(buildTemplateCsv(['name', 'city'], { city: 'Lima', name: 'Casa A' })).toBe('name,city\nCasa A,Lima\n');
  });
});
