import { describe, it, expect, vi } from 'vitest';
import { balancesByUnit, type ContractBalance } from '@/lib/finance/contract-balances';

vi.mock('@/lib/db', () => ({ db: {} }));

const row = (unitId: string, balanceCents: number, overdueCents: number, contractId = `${unitId}-${balanceCents}`): ContractBalance => ({
  contractId, contractStatus: 'active', unitId, unitLabel: unitId.toUpperCase(), propertyId: 'p1', propertyName: 'Torre',
  chargedCents: balanceCents, paidCents: 0, balanceCents, overdueCents,
});

describe('balancesByUnit', () => {
  it('folds every contract of a unit into one row and keeps units apart', () => {
    expect(balancesByUnit([row('a', 1000, 500), row('b', 200, 0), row('a', -300, 0)])).toEqual([
      { unitId: 'a', unitLabel: 'A', balanceCents: 700, overdueCents: 500 },
      { unitId: 'b', unitLabel: 'B', balanceCents: 200, overdueCents: 0 },
    ]);
  });

  it('returns nothing for no contracts', () => {
    expect(balancesByUnit([])).toEqual([]);
  });
});
