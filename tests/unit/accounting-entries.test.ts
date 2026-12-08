import { describe, it, expect } from 'vitest';
import { entryProblem, expenseEntry, fingerprint, paymentEntry, type RoleAccounts } from '@/lib/accounting/entries';
import { formatCents, toCents } from '@/lib/accounting/money';
import { ManualEntrySchema } from '@/lib/accounting/schemas';
import { planSync } from '@/lib/accounting/sync-plan';

const accounts: RoleAccounts = { cash: 'cash', bank: 'bank', income: 'income', expense: 'expense' };
const payment = { id: 'p1', paidAt: '2026-10-05', amount: '850.5', currency: 'PEN', method: 'transfer', tenantName: 'Ana', reference: 'OP-1' };
const expense = { id: 'e1', incurredOn: '2026-10-02', amount: '120.50', currency: 'PEN', description: 'Gasfitero', categoryName: 'Mantenimiento' };
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

describe('money', () => {
  it('converts decimal text to cents, rounding half up', () => {
    expect(toCents('850')).toBe(85000);
    expect(toCents('0.1')).toBe(10);
    expect(toCents('1.005')).toBe(101);
    expect(toCents('1.004')).toBe(100);
    expect(toCents('-2.50')).toBe(-250);
    expect(() => toCents('1e3')).toThrow();
  });

  it('formats cents', () => {
    expect(formatCents(85050)).toBe('850.50');
    expect(formatCents(-5)).toBe('-0.05');
  });
});

describe('entryProblem', () => {
  const debit = (c: number) => ({ accountId: 'a', debitCents: c, creditCents: 0 });
  const credit = (c: number) => ({ accountId: 'b', debitCents: 0, creditCents: c });

  it('accepts balanced entries', () => {
    expect(entryProblem([debit(100), credit(60), credit(40)])).toBeNull();
  });

  it('rejects unbalanced, single-line and two-sided lines', () => {
    expect(entryProblem([debit(100), credit(99)])).toBe('unbalanced');
    expect(entryProblem([debit(100)])).toBe('too_few_lines');
    expect(entryProblem([{ accountId: 'a', debitCents: 1, creditCents: 1 }, credit(0)])).toBe('invalid_line');
    expect(entryProblem([debit(0), credit(0)])).toBe('invalid_line');
    expect(entryProblem([debit(1.5), credit(1.5)])).toBe('invalid_line');
  });
});

describe('generated entries', () => {
  it('payment debits bank (or cash) and credits income, balanced', () => {
    const draft = paymentEntry(payment, accounts);
    expect(draft).toMatchObject({ entryDate: '2026-10-05', sourceType: 'payment', sourceId: 'p1', description: 'Cobro alquiler - Ana - OP-1' });
    expect(draft.lines).toEqual([
      { accountId: 'bank', debitCents: 85050, creditCents: 0 },
      { accountId: 'income', debitCents: 0, creditCents: 85050 },
    ]);
    expect(entryProblem(draft.lines)).toBeNull();
    expect(paymentEntry({ ...payment, method: 'cash' }, accounts).lines[0].accountId).toBe('cash');
  });

  it('expense debits expense and credits bank', () => {
    const draft = expenseEntry(expense, accounts);
    expect(draft.description).toBe('Mantenimiento - Gasfitero');
    expect(draft.lines.map((l) => [l.accountId, l.debitCents, l.creditCents])).toEqual([['expense', 12050, 0], ['bank', 0, 12050]]);
  });

  it('fingerprint changes when the amount changes', () => {
    expect(fingerprint(paymentEntry(payment, accounts))).not.toBe(fingerprint(paymentEntry({ ...payment, amount: '851' }, accounts)));
  });
});

describe('planSync period lock', () => {
  const draft = paymentEntry(payment, accounts);
  const existing = (over: Partial<{ id: string; period: string; fingerprint: string | null; sourceId: string }> = {}) => ({
    id: 'x1', sourceType: 'payment', sourceId: 'p1', period: '2026-10', fingerprint: fingerprint(draft), ...over,
  });

  it('writes nothing when the target period is closed', () => {
    const plan = planSync({ period: '2026-10', desired: [draft], existing: [existing({ fingerprint: 'old' })], closedPeriods: new Set(['2026-10']) });
    expect(plan).toEqual({ remove: [], insert: [], locked: [] });
  });

  it('skips unchanged entries', () => {
    const plan = planSync({ period: '2026-10', desired: [draft], existing: [existing()], closedPeriods: new Set() });
    expect(plan).toEqual({ remove: [], insert: [], locked: [] });
  });

  it('replaces changed entries and removes stale ones', () => {
    const plan = planSync({
      period: '2026-10',
      desired: [draft],
      existing: [existing({ fingerprint: 'old' }), existing({ id: 'x2', sourceId: 'gone' })],
      closedPeriods: new Set(),
    });
    expect(plan.remove.sort()).toEqual(['x1', 'x2']);
    expect(plan.insert).toEqual([draft]);
  });

  it('locks a source whose entry lives in a closed period', () => {
    const plan = planSync({
      period: '2026-10',
      desired: [draft],
      existing: [existing({ period: '2026-09', fingerprint: 'old' })],
      closedPeriods: new Set(['2026-09']),
    });
    expect(plan).toEqual({ remove: [], insert: [], locked: [draft] });
  });
});

describe('ManualEntrySchema', () => {
  const base = { entryDate: '2026-10-05', description: 'Ajuste' };

  it('parses amounts into cents', () => {
    const parsed = ManualEntrySchema.parse({ ...base, lines: [{ accountId: uuid(1), debit: '10.5' }, { accountId: uuid(2), credit: '10.50' }] });
    expect(parsed.currency).toBe('PEN');
    expect(parsed.lines).toEqual([
      { accountId: uuid(1), debitCents: 1050, creditCents: 0 },
      { accountId: uuid(2), debitCents: 0, creditCents: 1050 },
    ]);
  });

  it('rejects unbalanced entries, bad dates and negative amounts', () => {
    expect(ManualEntrySchema.safeParse({ ...base, lines: [{ accountId: uuid(1), debit: '10' }, { accountId: uuid(2), credit: '9' }] }).success).toBe(false);
    expect(ManualEntrySchema.safeParse({ ...base, entryDate: '2026-02-30', lines: [{ accountId: uuid(1), debit: '1' }, { accountId: uuid(2), credit: '1' }] }).success).toBe(false);
    expect(ManualEntrySchema.safeParse({ ...base, lines: [{ accountId: uuid(1), debit: '-1' }, { accountId: uuid(2), credit: '-1' }] }).success).toBe(false);
  });
});
