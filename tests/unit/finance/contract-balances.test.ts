import { describe, it, expect, vi } from 'vitest';
import { balancesByUnit, formerOccupantsDebtCents, type ContractBalance } from '@/lib/finance/contract-balances';

vi.mock('@/lib/db', () => ({ db: {} }));

const row = (unitId: string, balanceCents: number, overdueCents: number, contractStatus = 'active', contractId = `${unitId}-${balanceCents}-${contractStatus}`): ContractBalance => ({
  contractId, contractStatus, unitId, unitLabel: unitId.toUpperCase(), propertyId: 'p1', propertyName: 'Torre',
  chargedCents: balanceCents, paidCents: 0, balanceCents, overdueCents,
});

describe('balancesByUnit', () => {
  it('keeps units apart and shows the active contract only', () => {
    expect(balancesByUnit([row('a', 1000, 500), row('b', 200, 0)])).toEqual([
      { unitId: 'a', unitLabel: 'A', balanceCents: 1000, overdueCents: 500 },
      { unitId: 'b', unitLabel: 'B', balanceCents: 200, overdueCents: 0 },
    ]);
  });

  it('never carries a previous holder debt or credit onto the unit', () => {
    const rows = [row('a', 90000, 90000, 'terminated'), row('a', -5000, 0, 'active')];
    expect(balancesByUnit(rows)).toEqual([{ unitId: 'a', unitLabel: 'A', balanceCents: -5000, overdueCents: 0 }]);
  });

  it('omits units whose contracts all ended', () => {
    expect(balancesByUnit([row('a', 1000, 1000, 'terminated')])).toEqual([]);
  });

  it('returns nothing for no contracts', () => {
    expect(balancesByUnit([])).toEqual([]);
  });
});

describe('formerOccupantsDebtCents', () => {
  it('adds the debt of ended contracts and lets no credit offset another contract', () => {
    const rows = [row('a', 40000, 40000, 'terminated'), row('b', -25000, 0, 'terminated'), row('c', 10000, 0, 'expired'), row('d', 99999, 99999, 'active')];
    expect(formerOccupantsDebtCents(rows)).toBe(50000);
  });

  it('is zero without ended contracts', () => {
    expect(formerOccupantsDebtCents([row('a', 1000, 0)])).toBe(0);
  });
});
