import { describe, it, expect } from 'vitest';
import { normalizeSendStatus, STATEMENT_SEND_STATUSES, STATEMENT_STATUS_CLASSES } from '@/lib/finance/statement-status';
import { StatementListQuerySchema, UpdateStatementStatusSchema } from '@/lib/schemas/statement';
import { groupStatements, unitDisplayLabel, type StatementViewRow } from '@/lib/finance/statement-view';

describe('normalizeSendStatus', () => {
  it('keeps the four known statuses', () => {
    for (const status of STATEMENT_SEND_STATUSES) expect(normalizeSendStatus(status)).toBe(status);
  });

  it('maps draft, null and unknown values to pending', () => {
    expect(normalizeSendStatus('draft')).toBe('pending');
    expect(normalizeSendStatus(null)).toBe('pending');
    expect(normalizeSendStatus(undefined)).toBe('pending');
    expect(normalizeSendStatus('whatever')).toBe('pending');
  });

  it('has a badge class for every status', () => {
    for (const status of STATEMENT_SEND_STATUSES) expect(STATEMENT_STATUS_CLASSES[status]).toBeTruthy();
  });
});

describe('UpdateStatementStatusSchema', () => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';

  it('accepts one or many ids with a known status', () => {
    expect(UpdateStatementStatusSchema.safeParse({ ids: [id], status: 'sent' }).success).toBe(true);
  });

  it('rejects empty ids, non-uuid ids, unknown statuses and draft', () => {
    expect(UpdateStatementStatusSchema.safeParse({ ids: [], status: 'sent' }).success).toBe(false);
    expect(UpdateStatementStatusSchema.safeParse({ ids: ['x'], status: 'sent' }).success).toBe(false);
    expect(UpdateStatementStatusSchema.safeParse({ ids: [id], status: 'draft' }).success).toBe(false);
    expect(UpdateStatementStatusSchema.safeParse({ ids: [id], status: null }).success).toBe(false);
  });
});

describe('StatementListQuerySchema', () => {
  it('defaults to the tenant view and all statuses', () => {
    expect(StatementListQuerySchema.parse({})).toEqual({ view: 'tenant', status: 'all' });
  });

  it('accepts the unit view and a status filter', () => {
    expect(StatementListQuerySchema.parse({ view: 'unit', status: 'to_send' })).toEqual({ view: 'unit', status: 'to_send' });
  });

  it('falls back to defaults on garbage or repeated params', () => {
    expect(StatementListQuerySchema.parse({ view: 'nope', status: ['sent', 'error'] })).toEqual({ view: 'tenant', status: 'all' });
  });
});

describe('groupStatements', () => {
  const row = (id: string, unitId: string | null, unitLabel: string | null, propertyName: string | null): StatementViewRow & { id: string } =>
    ({ id, unitId, unitLabel, propertyName });
  const rows = [row('1', 'u2', 'B-1', 'Torre'), row('2', 'u1', 'A-1', 'Torre'), row('3', 'u2', 'B-1', 'Torre'), row('4', null, null, null)];

  it('keeps one header-less group in the tenant view', () => {
    expect(groupStatements(rows, 'tenant', 'Sin unidad')).toEqual([{ key: 'all', label: null, rows }]);
  });

  it('groups by unit id, sorted by property and unit label, with a bucket for no unit', () => {
    const groups = groupStatements(rows, 'unit', 'Sin unidad');
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([
      ['Sin unidad', ['4']],
      ['Torre · A-1', ['2']],
      ['Torre · B-1', ['1', '3']],
    ]);
  });

  it('labels a unit with property and unit', () => {
    expect(unitDisplayLabel(row('5', 'u', 'C-2', 'Casa'))).toBe('Casa · C-2');
    expect(unitDisplayLabel(row('6', null, null, null))).toBeNull();
  });
});
