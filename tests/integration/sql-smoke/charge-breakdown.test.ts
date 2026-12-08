import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as schema from '@/lib/db/schema';
import { RENT_CONCEPT } from '@/lib/finance/charge-breakdown';
import { createSmokeDb, seedContract, seedOrg, seedProperty, seedUnit, type SmokeHandle } from './setup';

const auth = vi.hoisted(() => ({ orgId: '', fail: false }));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => {
    if (auth.fail) throw new Error('unauthorized');
    return { userId: 'user-1', orgId: auth.orgId, role: 'admin', profile: {} };
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));

let smoke: SmokeHandle;

beforeAll(async () => {
  smoke = await createSmokeDb();
});

afterAll(async () => {
  await smoke.close();
});

async function seedBuilding(scale: number) {
  const db = smoke.db;
  const org = await seedOrg(db);
  const torre = await seedProperty(db, org.id, { name: 'Torre' });
  const casa = await seedProperty(db, org.id, { name: 'Casa' });
  const u1 = await seedUnit(db, org.id, torre.id, { label: '101' });
  const u2 = await seedUnit(db, org.id, torre.id, { label: '102' });
  const u3 = await seedUnit(db, org.id, casa.id, { label: 'C1' });
  const c1 = await seedContract(db, org.id, u1.id);
  const c2 = await seedContract(db, org.id, u2.id);
  const c3 = await seedContract(db, org.id, u3.id);
  const now = new Date();
  const charge = (on: typeof c1, values: Partial<typeof schema.charges.$inferInsert>) => ({
    orgId: org.id, contractId: on.contract.id, tenantId: on.tenant.id, amount: '1.00', createdAt: now, updatedAt: now, ...values,
  });

  const [ascensor] = await db.insert(schema.commonCharges).values({
    orgId: org.id, propertyId: torre.id, description: 'Mantenimiento ascensor', totalAmount: String(100 * scale),
    method: 'equal', period: '2026-03-01', dueDate: '2026-03-15', createdAt: now,
  }).returning();
  const [concept] = await db.insert(schema.chargeConcepts).values({ orgId: org.id, description: 'Limpieza', createdAt: now, updatedAt: now }).returning();

  await db.insert(schema.charges).values([
    charge(c1, { kind: 'rent', period: '2026-01-01', amount: String(1000 * scale) }),
    charge(c1, { kind: 'rent', period: '2026-02-01', amount: String(1000 * scale) }),
    charge(c3, { kind: 'rent', period: '2026-02-01', amount: String(700 * scale) }),
    charge(c1, { period: '2026-03-01', description: 'Mantenimiento ascensor', commonChargeId: ascensor.id, amount: String(50 * scale) }),
    charge(c2, { period: '2026-03-01', description: 'Mantenimiento ascensor', commonChargeId: ascensor.id, amount: String(50 * scale) }),
    charge(c1, { period: '2026-03-01', description: 'Servicio agua #123 2026-03', amount: String(30 * scale) }),
    charge(c1, { period: '2026-04-01', description: 'Servicio agua #123 2026-04', amount: String(35 * scale) }),
    charge(c1, { period: '2026-05-01', description: 'Multa ruido', amount: String(80 * scale) }),
    charge(c1, { period: null, dueDate: '2026-12-10', description: 'Llave extra', amount: String(15 * scale) }),
    charge(c1, { kind: 'rent', period: '2025-12-01', amount: String(999 * scale) }),
  ]);
  await db.insert(schema.additionalCharges).values([
    { orgId: org.id, contractId: c1.contract.id, mes: '05', anio: 2026, amount: String(80 * scale), description: 'Multa ruido', createdAt: now, updatedAt: now },
    { orgId: org.id, contractId: c2.contract.id, conceptId: concept.id, mes: '6', anio: 2026, amount: String(40 * scale), createdAt: now, updatedAt: now },
    { orgId: org.id, contractId: c2.contract.id, mes: '06', anio: 2027, amount: String(999 * scale), description: 'Next year', createdAt: now, updatedAt: now },
  ]);
  return { org, torre, casa, u1, u2 };
}

const summary = (report: { rows: Array<{ concept: string; months: number[]; total: number }> }) =>
  Object.fromEntries(report.rows.map((row) => [row.concept, row.total]));

describe('charge breakdown (real SQL)', () => {
  it('aggregates rent, common, utility and additional charges per concept and month for one org', async () => {
    const { org, torre, u2 } = await seedBuilding(1);
    await seedBuilding(1000);
    const { chargeBreakdown } = await import('@/lib/finance/charge-breakdown-query');

    const all = await chargeBreakdown(org.id, { year: 2026 });
    expect(summary(all)).toEqual({
      [RENT_CONCEPT]: 2700,
      'Limpieza': 40,
      'Llave extra': 15,
      'Mantenimiento ascensor': 100,
      'Multa ruido': 80,
      'Servicio agua #123': 65,
    });
    expect(all.rows[0].concept).toBe(RENT_CONCEPT);
    expect(all.rows[0].months.slice(0, 3)).toEqual([1000, 1700, 0]);
    expect(all.monthTotals[2]).toBe(130);
    expect(all.monthTotals[11]).toBe(15);
    expect(all.total).toBe(3000);

    const byProperty = await chargeBreakdown(org.id, { year: 2026, propertyId: torre.id });
    expect(summary(byProperty)[RENT_CONCEPT]).toBe(2000);

    const byUnit = await chargeBreakdown(org.id, { year: 2026, unitId: u2.id });
    expect(summary(byUnit)).toEqual({ 'Limpieza': 40, 'Mantenimiento ascensor': 50 });

    expect((await chargeBreakdown(org.id, { year: 2025 })).total).toBe(999);
  });

  it('never returns another org\'s charges when filtering by its property or unit ids', async () => {
    const mine = await seedBuilding(1);
    const theirs = await seedBuilding(7);
    const { chargeBreakdown, unitOptions } = await import('@/lib/finance/charge-breakdown-query');

    expect((await chargeBreakdown(mine.org.id, { year: 2026, propertyId: theirs.torre.id })).rows).toEqual([]);
    expect((await chargeBreakdown(mine.org.id, { year: 2026, unitId: theirs.u1.id })).rows).toEqual([]);
    const units = await unitOptions(mine.org.id);
    expect(units.map((unit) => unit.id).sort()).not.toContain(theirs.u1.id);
    expect(units).toHaveLength(3);
  });

  it('serves the CSV export to admins, rejects bad input and denies cross-org filters', async () => {
    const mine = await seedBuilding(1);
    const theirs = await seedBuilding(3);
    auth.orgId = mine.org.id;
    const { GET } = await import('@/app/api/admin/reports/charge-breakdown/route');
    const { NextRequest } = await import('next/server');
    const url = (query: string) => new NextRequest(`http://localhost/api/admin/reports/charge-breakdown?${query}`);

    const response = await GET(url(`year=2026&property_id=${mine.torre.id}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/csv');
    expect(response.headers.get('content-disposition')).toContain('charges-2026.csv');
    const body = await response.text();
    expect(body).toContain('rent,1000.00,1000.00,0.00');
    expect(body).toContain('Mantenimiento ascensor,0.00,0.00,100.00');
    expect(body.trim().split('\r\n').at(-1)).toMatch(/^total,1000\.00,1000\.00,130\.00,35\.00,80\.00,40\.00,/);

    const foreign = await (await GET(url(`year=2026&property_id=${theirs.torre.id}`))).text();
    expect(foreign.trim().split('\r\n')).toHaveLength(2);
    expect(foreign).toContain('total,0.00,0.00');

    expect((await GET(url('year=abc'))).status).toBe(400);
    expect((await GET(url(`unit_id=${'x'.repeat(65)}`))).status).toBe(400);

    auth.fail = true;
    expect((await GET(url('year=2026'))).status).toBe(401);
    auth.fail = false;
  });
});
