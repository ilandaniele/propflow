/**
 * Real-SQL smoke test for the panel "Renta cobrada" KPI and its per-unit
 * detail (src/lib/dashboard/rent-collected.ts) on local D1: month and property
 * filters, month boundaries, search-param validation, org scoping, and that
 * the KPI equals the sum of the per-unit rows and of the Payments page
 * monthly bucket (computePaymentKpis.byMonth).
 */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as schema from '@/lib/db/schema';
import { computePaymentKpis } from '@/lib/finance/payment-kpis';
import { createSmokeDb, seedOrg, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

let smoke: { db: SmokeDb; close: () => Promise<void> };

beforeAll(async () => {
  smoke = await createSmokeDb();
  dbBox.current = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const NOW = new Date(Date.UTC(2026, 10, 15, 12));

async function seedRentOrg(db: SmokeDb, scale: number) {
  const org = await seedOrg(db);
  const north = await seedProperty(db, org.id, { name: 'North' });
  const south = await seedProperty(db, org.id, { name: 'South' });
  const unitN1 = await seedUnit(db, org.id, north.id, { label: 'N1' });
  const unitN2 = await seedUnit(db, org.id, north.id, { label: 'N2' });
  const unitS1 = await seedUnit(db, org.id, south.id, { label: 'S1' });
  await seedUnit(db, org.id, south.id, { label: 'S2-no-payments' });
  const pay = (contract: { id: string; tenantId: string }, amount: number, paidAt: string, status = 'approved') => ({
    orgId: org.id, contractId: contract.id, tenantId: contract.tenantId, amount: String(amount * scale), paidAt, status,
  });
  const n1 = (await seedContract(db, org.id, unitN1.id)).contract;
  const n2 = (await seedContract(db, org.id, unitN2.id)).contract;
  const s1 = (await seedContract(db, org.id, unitS1.id)).contract;
  await db.insert(schema.payments).values([
    pay(n1, 300, '2026-11-01'),
    pay(n1, 100, '2026-11-30'),
    pay(n2, 50, '2026-11-10', 'pending'),
    pay(n2, 25, '2026-11-12', 'rejected'),
    pay(s1, 70, '2026-11-20'),
    pay(n1, 200, '2026-12-01'),
    pay(s1, 40, '2026-10-31'),
  ]);
  return { org, north, south };
}

describe('rent collected (real SQL)', () => {
  it('filters the KPI by month and property, one org only', async () => {
    const { getDashboardKpis } = await import('@/lib/dashboard/queries');
    const a = await seedRentOrg(smoke.db, 1);
    await seedRentOrg(smoke.db, 100);

    const kpi = async (month: string, propertyId?: string) =>
      (await getDashboardKpis(a.org.id, NOW, { month, propertyId })).rentCollected;

    expect(await kpi('2026-11')).toBe(470);
    expect(await kpi('2026-11', a.north.id)).toBe(400);
    expect(await kpi('2026-11', a.south.id)).toBe(70);
    expect(await kpi('2026-12')).toBe(200);
    expect(await kpi('2026-10')).toBe(40);
    expect(await kpi('2025-01')).toBe(0);
    expect((await getDashboardKpis(a.org.id, NOW)).rentCollected).toBe(470);
  });

  it('lists collected amount per unit, matching the KPI and the Payments page bucket', async () => {
    const { getDashboardKpis } = await import('@/lib/dashboard/queries');
    const { getRentCollectedByUnit } = await import('@/lib/dashboard/rent-collected');
    const a = await seedRentOrg(smoke.db, 1);
    await seedRentOrg(smoke.db, 100);

    const rows = await getRentCollectedByUnit(a.org.id, { month: '2026-11' });
    expect(rows.map((r) => [r.propertyName, r.unitLabel, r.collected])).toEqual([
      ['North', 'N1', 400],
      ['South', 'S1', 70],
    ]);

    const filtered = await getRentCollectedByUnit(a.org.id, { month: '2026-11', propertyId: a.south.id });
    expect(filtered.map((r) => r.unitLabel)).toEqual(['S1']);

    const sum = rows.reduce((total, r) => total + r.collected, 0);
    expect(sum).toBe((await getDashboardKpis(a.org.id, NOW, { month: '2026-11' })).rentCollected);

    const paymentRows = await smoke.db.select().from(schema.payments);
    const orgPayments = paymentRows.filter((p) => p.orgId === a.org.id);
    expect(computePaymentKpis(orgPayments).byMonth['2026-11']).toBe(sum);
  });

  it('resolves search params: invalid month falls back, foreign or unknown property is dropped', async () => {
    const { resolveRentCollectedFilter } = await import('@/lib/dashboard/rent-collected');
    const a = await seedRentOrg(smoke.db, 1);
    const b = await seedRentOrg(smoke.db, 1);

    const own = await resolveRentCollectedFilter(a.org.id, { month: '2026-09', property: a.north.id }, NOW);
    expect(own.filter).toEqual({ month: '2026-09', propertyId: a.north.id });
    expect(own.properties.map((p) => p.name)).toEqual(['North', 'South']);
    expect(own.showUnits).toBe(false);
    expect((await resolveRentCollectedFilter(a.org.id, { detail: 'units' }, NOW)).showUnits).toBe(true);
    expect((await resolveRentCollectedFilter(a.org.id, { detail: 'all' }, NOW)).showUnits).toBe(false);

    for (const month of ['2026-13', '2026-1', 'nope', '2026-11-01', ['2026-09', '2026-10']]) {
      expect((await resolveRentCollectedFilter(a.org.id, { month }, NOW)).filter.month).toBe('2026-11');
    }
    expect((await resolveRentCollectedFilter(a.org.id, { property: b.north.id }, NOW)).filter.propertyId).toBeUndefined();
    expect((await resolveRentCollectedFilter(a.org.id, { property: "x' OR 1=1 --" }, NOW)).filter.propertyId).toBeUndefined();
  });
});
