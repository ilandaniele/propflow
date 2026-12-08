import { describe, it, expect } from 'vitest';
import {
  allocateCents,
  centsToAmount,
  chargesForShares,
  splitCommonCharge,
  toCents,
  type CommonSplitUnit,
  type UnitShare,
} from '@/lib/finance/common-charge-split';

const unit = (label: string, areaM2: number | null = null): CommonSplitUnit => ({ unitId: `u-${label}`, label, areaM2 });
const units = (count: number) => Array.from({ length: count }, (_, index) => unit(String(index + 1)));
const sum = (parts: number[]) => parts.reduce((total, part) => total + part, 0);

function sharesOf(result: ReturnType<typeof splitCommonCharge>): UnitShare[] {
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result.shares;
}

describe('toCents / centsToAmount', () => {
  it('converts amounts without float drift', () => {
    expect(toCents(1950)).toBe(195000);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(centsToAmount(1434)).toBe('14.34');
    expect(centsToAmount(5)).toBe('0.05');
  });
});

describe('allocateCents', () => {
  it('rounds every part down and gives leftover cents one by one to the first parts', () => {
    expect(allocateCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateCents(200, [1, 1, 1])).toEqual([67, 67, 66]);
    expect(allocateCents(5, [1, 1, 1, 1, 1, 1, 1])).toEqual([1, 1, 1, 1, 1, 0, 0]);
  });

  it('splits proportionally to weights', () => {
    expect(allocateCents(1000, [1, 3])).toEqual([250, 750]);
    expect(allocateCents(1000, [1, 2])).toEqual([334, 666]);
  });

  it('stays exact with huge totals and weights (no float overflow)', () => {
    const parts = allocateCents(999_999_999_99, [123_456_78, 987_654_32, 1]);
    expect(sum(parts)).toBe(999_999_999_99);
  });

  it('always adds up to the total', () => {
    for (let total = 1; total < 500; total += 7) {
      for (const weights of [[1], [1, 1], [3, 7, 11], [5000, 1, 1, 1], [9, 9, 9, 9, 9, 9]]) {
        expect(sum(allocateCents(total, weights))).toBe(total);
      }
    }
  });
});

describe('splitCommonCharge — equal', () => {
  it('ticket example: S/ 1,950 among 136 units gives S/ 14.34 and adds up exactly', () => {
    const shares = sharesOf(splitCommonCharge(1950, 'equal', units(136)));
    expect(shares).toHaveLength(136);
    expect(sum(shares.map((share) => share.cents))).toBe(195000);
    const amounts = shares.map((share) => centsToAmount(share.cents));
    expect(amounts.slice(0, 112).every((amount) => amount === '14.34')).toBe(true);
    expect(amounts.slice(112).every((amount) => amount === '14.33')).toBe(true);
  });

  it('gives leftover cents to the first units by label in natural order', () => {
    const shares = sharesOf(splitCommonCharge(1, 'equal', [unit('10'), unit('2'), unit('1')]));
    expect(shares.map((share) => share.label)).toEqual(['1', '2', '10']);
    expect(shares.map((share) => share.cents)).toEqual([34, 33, 33]);
  });

  it('orders labels ignoring case and breaks ties by unit id', () => {
    const shares = sharesOf(splitCommonCharge(0.03, 'equal', [
      { unitId: 'b', label: 'Dpto 1', areaM2: null },
      { unitId: 'a', label: 'dpto 1', areaM2: null },
      { unitId: 'c', label: 'Dpto 0', areaM2: null },
    ]));
    expect(shares.map((share) => share.unitId)).toEqual(['c', 'a', 'b']);
  });

  it('divides exact amounts with no leftover', () => {
    const shares = sharesOf(splitCommonCharge(300, 'equal', units(3)));
    expect(shares.map((share) => share.cents)).toEqual([10000, 10000, 10000]);
  });

  it('gives the whole total to a single unit', () => {
    expect(sharesOf(splitCommonCharge(123.45, 'equal', units(1)))[0].cents).toBe(12345);
  });

  it('leaves zero-cent shares when the total is smaller than one cent per unit', () => {
    const shares = sharesOf(splitCommonCharge(0.02, 'equal', units(3)));
    expect(shares.map((share) => share.cents)).toEqual([1, 1, 0]);
  });

  it('ignores areas', () => {
    const shares = sharesOf(splitCommonCharge(10, 'equal', [unit('A', 100), unit('B', null)]));
    expect(shares.map((share) => share.cents)).toEqual([500, 500]);
  });

  it('does not mutate the input', () => {
    const input = [unit('2'), unit('1')];
    splitCommonCharge(10, 'equal', input);
    expect(input.map((item) => item.label)).toEqual(['2', '1']);
  });
});

describe('splitCommonCharge — area', () => {
  it('splits proportionally to m²', () => {
    const shares = sharesOf(splitCommonCharge(1000, 'area', [unit('A', 50), unit('B', 150)]));
    expect(shares.map((share) => share.cents)).toEqual([25000, 75000]);
  });

  it('handles decimal areas and keeps the total exact', () => {
    const shares = sharesOf(splitCommonCharge(1950, 'area', [unit('101', 45.5), unit('102', 62.75), unit('103', 80.1)]));
    expect(sum(shares.map((share) => share.cents))).toBe(195000);
    expect(shares.map((share) => share.cents)).toEqual([47107, 64965, 82928]);
  });

  it('gives leftover cents to the first units', () => {
    const shares = sharesOf(splitCommonCharge(1, 'area', [unit('A', 10), unit('B', 10), unit('C', 10)]));
    expect(shares.map((share) => share.cents)).toEqual([34, 33, 33]);
  });

  it('reports every unit without m² so the user can fix them', () => {
    const result = splitCommonCharge(100, 'area', [unit('3', 20), unit('1', null), unit('2', 0)]);
    expect(result).toEqual({ ok: false, reason: 'missing_area', unitLabels: ['1', '2'] });
  });

  it('treats an area that rounds to 0.00 as missing', () => {
    expect(splitCommonCharge(100, 'area', [unit('A', 0.001)])).toMatchObject({ ok: false, reason: 'missing_area' });
  });
});

describe('splitCommonCharge — invalid input', () => {
  it('rejects zero, negative, sub-cent and non-finite totals', () => {
    for (const total of [0, -5, 0.004, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(splitCommonCharge(total, 'equal', units(2))).toEqual({ ok: false, reason: 'invalid_total' });
    }
  });

  it('rejects a property with no units', () => {
    expect(splitCommonCharge(100, 'equal', [])).toEqual({ ok: false, reason: 'no_units' });
  });
});

describe('chargesForShares', () => {
  const share = (unitId: string, cents: number): UnitShare => ({ unitId, label: unitId, cents });
  const occupant = (unitId: string, contractId: string) => ({ unitId, contractId, tenantId: `t-${contractId}` });

  it('creates one charge per occupied unit', () => {
    const charges = chargesForShares([share('A', 1434), share('B', 1433)], [occupant('A', 'c1'), occupant('B', 'c2')]);
    expect(charges).toEqual([
      { unitId: 'A', contractId: 'c1', tenantId: 't-c1', cents: 1434 },
      { unitId: 'B', contractId: 'c2', tenantId: 't-c2', cents: 1433 },
    ]);
  });

  it('bills nothing for units without a contract', () => {
    const charges = chargesForShares([share('A', 1000), share('B', 1000)], [occupant('A', 'c1')]);
    expect(charges.map((charge) => charge.unitId)).toEqual(['A']);
  });

  it('splits a unit share equally among its contracts, exact to the cent', () => {
    const charges = chargesForShares([share('A', 1001)], [occupant('A', 'c1'), occupant('A', 'c2'), occupant('A', 'c3')]);
    expect(charges.map((charge) => charge.cents)).toEqual([334, 334, 333]);
  });

  it('skips zero-cent shares and zero-cent parts', () => {
    expect(chargesForShares([share('A', 0)], [occupant('A', 'c1')])).toEqual([]);
    const charges = chargesForShares([share('A', 1)], [occupant('A', 'c1'), occupant('A', 'c2')]);
    expect(charges.map((charge) => charge.contractId)).toEqual(['c1']);
  });

  it('end to end: billed plus unbilled shares add up to the total', () => {
    const shares = sharesOf(splitCommonCharge(1950, 'equal', units(136)));
    const occupants = shares.filter((_, index) => index % 2 === 0).map((item) => occupant(item.unitId, `c-${item.unitId}`));
    const billed = sum(chargesForShares(shares, occupants).map((charge) => charge.cents));
    const unbilled = sum(shares.filter((_, index) => index % 2 === 1).map((item) => item.cents));
    expect(billed + unbilled).toBe(195000);
  });
});
