export const COMMON_SPLIT_METHODS = ['equal', 'area'] as const;
export type CommonSplitMethod = (typeof COMMON_SPLIT_METHODS)[number];

export interface CommonSplitUnit {
  unitId: string;
  label: string;
  areaM2: number | null;
}

export interface UnitShare {
  unitId: string;
  label: string;
  cents: number;
}

export interface UnitOccupant {
  unitId: string;
  contractId: string;
  tenantId: string;
}

export interface ContractCharge extends UnitOccupant {
  cents: number;
}

export type CommonSplitResult =
  | { ok: true; shares: UnitShare[] }
  | { ok: false; reason: 'invalid_total' | 'no_units' }
  | { ok: false; reason: 'missing_area'; unitLabels: string[] };

export const labelCollator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

export const toCents = (amount: number) => Math.round(amount * 100);

export const centsToAmount = (cents: number) => (cents / 100).toFixed(2);

/**
 * Splits `totalCents` proportionally to integer `weights`: every part is rounded down,
 * then the leftover cents go one by one to the first parts, so the parts add up to the total.
 */
export function allocateCents(totalCents: number, weights: readonly number[]): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + BigInt(weight), BigInt(0));
  const cents = weights.map((weight) => Number((BigInt(totalCents) * BigInt(weight)) / weightSum));
  let leftover = totalCents - cents.reduce((sum, part) => sum + part, 0);
  for (let index = 0; leftover > 0; index += 1, leftover -= 1) cents[index] += 1;
  return cents;
}

function sortByLabel(units: readonly CommonSplitUnit[]): CommonSplitUnit[] {
  return [...units].sort((a, b) => labelCollator.compare(a.label, b.label) || a.unitId.localeCompare(b.unitId));
}

const hasArea = (unit: CommonSplitUnit) => unit.areaM2 !== null && toCents(unit.areaM2) > 0;

export function splitCommonCharge(totalAmount: number, method: CommonSplitMethod, units: readonly CommonSplitUnit[]): CommonSplitResult {
  const totalCents = toCents(totalAmount);
  if (!Number.isFinite(totalAmount) || totalCents <= 0) return { ok: false, reason: 'invalid_total' };
  if (units.length === 0) return { ok: false, reason: 'no_units' };

  const ordered = sortByLabel(units);
  if (method === 'area') {
    const missing = ordered.filter((unit) => !hasArea(unit));
    if (missing.length > 0) return { ok: false, reason: 'missing_area', unitLabels: missing.map((unit) => unit.label) };
  }

  const weights = ordered.map((unit) => (method === 'area' ? toCents(unit.areaM2 ?? 0) : 1));
  const cents = allocateCents(totalCents, weights);
  return { ok: true, shares: ordered.map((unit, index) => ({ unitId: unit.unitId, label: unit.label, cents: cents[index] })) };
}

/** One charge per contract: a unit's share is split equally among the contracts living in it; units with no contract bill nothing. */
export function chargesForShares(shares: readonly UnitShare[], occupants: readonly UnitOccupant[]): ContractCharge[] {
  return shares.flatMap((share) => {
    const unitOccupants = occupants.filter((occupant) => occupant.unitId === share.unitId);
    if (share.cents === 0 || unitOccupants.length === 0) return [];
    const parts = allocateCents(share.cents, unitOccupants.map(() => 1));
    return unitOccupants
      .map((occupant, index) => ({ ...occupant, cents: parts[index] }))
      .filter((charge) => charge.cents > 0);
  });
}
