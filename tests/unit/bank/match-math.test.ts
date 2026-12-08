import { describe, it, expect } from 'vitest';
import { autoMatches, suggestMatch, matchScore } from '@/lib/bank/match-math';

const line = { postedOn: '2026-03-05', description: 'TRANSF DE JUAN PEREZ', reference: 'OP-991', amount: '1200.00' };
const candidate = (id: string, extra: Partial<{ amount: string; paidAt: string; tenantName: string | null; reference: string | null }> = {}) => ({
  id, amount: '1200', paidAt: '2026-03-04', tenantName: null, reference: null, ...extra,
});

describe('bank match math', () => {
  it('scores reference and tenant name tokens', () => {
    expect(matchScore(line, candidate('a', { tenantName: 'Juan Pérez', reference: 'OP-991' }))).toBe(5);
    expect(matchScore(line, candidate('b', { tenantName: 'Ana Li' }))).toBe(0);
  });

  it('requires same amount within the date window', () => {
    expect(suggestMatch(line, [candidate('a', { amount: '1199.99' })])).toBeNull();
    expect(suggestMatch(line, [candidate('a', { paidAt: '2026-02-01' })])).toBeNull();
  });

  it('prefers higher score, then closer date', () => {
    const best = suggestMatch(line, [
      candidate('far', { paidAt: '2026-03-12' }),
      candidate('near', { paidAt: '2026-03-05' }),
      candidate('named', { paidAt: '2026-03-14', tenantName: 'Juan Perez' }),
    ]);
    expect(best?.id).toBe('named');
    expect(suggestMatch(line, [candidate('far', { paidAt: '2026-03-12' }), candidate('near', { paidAt: '2026-03-05' })])?.id).toBe('near');
  });
});

describe('autoMatches', () => {
  const lineWith = (id: string, extra: Partial<typeof line> = {}) => ({ id, ...line, ...extra });
  const named = (id: string, extra: Parameters<typeof candidate>[1] = {}) => candidate(id, { tenantName: 'Juan Perez', ...extra });

  it('needs positive evidence: a lone candidate by amount and date is not enough', () => {
    expect(autoMatches([lineWith('l1')], [candidate('p1')])).toEqual([]);
    expect(autoMatches([lineWith('l1')], [candidate('p1', { tenantName: 'Ana Li' })])).toEqual([]);
  });

  it('matches on a tenant name word in the description', () => {
    expect(autoMatches([lineWith('l1')], [named('p1')])).toEqual([{ lineId: 'l1', paymentId: 'p1' }]);
    expect(autoMatches([lineWith('l1', { description: 'TRANSF JUANITA PEREZOSO' })], [named('p1')])).toEqual([]);
  });

  it('matches on an exact reference of at least 4 characters, ignoring case and spaces', () => {
    const withReference = (reference: string | null, tenantReference: string) =>
      autoMatches([lineWith('l1', { reference })], [candidate('p1', { reference: tenantReference })]);
    expect(withReference(' op-991 ', 'OP-991')).toEqual([{ lineId: 'l1', paymentId: 'p1' }]);
    expect(withReference('OP-991', 'OP-99')).toEqual([]);
    expect(withReference('OP1', 'OP1')).toEqual([]);
    expect(withReference(null, 'OP-991')).toEqual([]);
  });

  it('ignores a tenant reference that is only a substring of the description', () => {
    expect(autoMatches([lineWith('l1', { description: 'PAGO OP-991 VARIOS', reference: null })], [candidate('p1', { reference: 'OP-991' })])).toEqual([]);
  });

  it('requires a strict margin over the next candidate', () => {
    const tied = [named('p1'), named('p2', { paidAt: '2026-03-05' })];
    expect(autoMatches([lineWith('l1')], tied)).toEqual([]);
    const referenced = [named('p1'), named('p2', { reference: 'OP-991' })];
    expect(autoMatches([lineWith('l1')], referenced)).toEqual([{ lineId: 'l1', paymentId: 'p2' }]);
    expect(autoMatches([lineWith('l1')], [named('p1'), candidate('p2')])).toEqual([{ lineId: 'l1', paymentId: 'p1' }]);
  });

  it('skips other amounts, dates outside the window and payments wanted by two lines', () => {
    expect(autoMatches([lineWith('l1')], [named('p1', { paidAt: '2026-01-01' }), named('p2', { amount: '1000' })])).toEqual([]);
    expect(autoMatches([lineWith('l1'), lineWith('l2')], [named('p1')])).toEqual([]);
  });
});
