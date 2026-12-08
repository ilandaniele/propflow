import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' } }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: vi.fn(async () => auth.ctx) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const UNIT_COUNT = 30;

async function seedBuilding({ withArea = true } = {}) {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id);
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'admin' };
  const property = await seedProperty(db, org.id);
  const buildingUnits = [];
  for (let index = 1; index <= UNIT_COUNT; index += 1) {
    buildingUnits.push(await seedUnit(db, org.id, property.id, { label: `Dpto ${index}`, areaM2: withArea ? String(40 + index) : null }));
  }
  for (const unit of buildingUnits.slice(0, UNIT_COUNT - 2)) await seedContract(db, org.id, unit.id);
  await seedContract(db, org.id, buildingUnits[0].id, { startDate: '2026-02-01' });
  await seedContract(db, org.id, buildingUnits[UNIT_COUNT - 1].id, { status: 'terminated', startDate: '2023-01-01', endDate: '2023-12-31' });
  return { org, property, buildingUnits };
}

const input = (propertyId: string, overrides: Record<string, string> = {}) => ({
  property_id: propertyId,
  description: 'Mantenimiento ascensores',
  total_amount: '1950',
  method: 'equal',
  month: '2026-03',
  due_date: '2026-04-10',
  ...overrides,
});

const chargesOf = (orgId: string) => db.select().from(schema.charges).where(eq(schema.charges.orgId, orgId));
const cents = (amounts: (string | null)[]) => amounts.reduce((sum, amount) => sum + Math.round(Number(amount) * 100), 0);

describe('common charges (real SQL)', () => {
  it('previews every unit, then creates one charge per contract linked to the common charge', async () => {
    const { previewCommonCharge, confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { org, property } = await seedBuilding();

    const preview = await previewCommonCharge(input(property.id));
    expect(preview.data?.rows).toHaveLength(UNIT_COUNT);
    expect(preview.data?.rows.slice(0, 2).map((row) => row.label)).toEqual(['Dpto 1', 'Dpto 2']);
    expect(preview.data?.rows.map((row) => row.amount).every((amount) => amount === '65.00')).toBe(true);
    expect(preview.data?.rows[0].tenants).toHaveLength(2);
    expect(preview.data).toMatchObject({ billedAmount: '1820.00', unbilledAmount: '130.00' });

    const result = await confirmCommonCharge(input(property.id));
    expect(result).toEqual({ data: { created: UNIT_COUNT - 1, billedAmount: '1820.00' } });

    const [header] = await db.select().from(schema.commonCharges).where(eq(schema.commonCharges.orgId, org.id));
    expect(header).toMatchObject({ propertyId: property.id, totalAmount: '1950.00', method: 'equal', period: '2026-03-01', dueDate: '2026-04-10' });
    const rows = await chargesOf(org.id);
    expect(rows).toHaveLength(UNIT_COUNT - 1);
    expect(rows.every((row) => row.commonChargeId === header.id && row.period === '2026-03-01' && row.description === 'Mantenimiento ascensores')).toBe(true);
    expect(cents(rows.map((row) => row.amount))).toBe(182000);
    expect(rows.filter((row) => row.amount === '32.50')).toHaveLength(2);
  });

  it('keeps the total exact to the cent when splitting by m²', async () => {
    const { previewCommonCharge } = await import('@/app/actions/common-charges');
    const { property } = await seedBuilding();
    const preview = await previewCommonCharge(input(property.id, { method: 'area', total_amount: '1000.01' }));
    expect(cents(preview.data?.rows.map((row) => row.amount) ?? [])).toBe(100001);
  });

  it('refuses a second common charge with the same concept and month', async () => {
    const { confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { org, property } = await seedBuilding();
    await confirmCommonCharge(input(property.id));
    expect((await confirmCommonCharge(input(property.id))).error?.code).toBe('DUPLICATE');
    expect(await chargesOf(org.id)).toHaveLength(UNIT_COUNT - 1);
  });

  it('names the units without m² when splitting by area', async () => {
    const { previewCommonCharge, confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { org, property } = await seedBuilding({ withArea: false });
    const preview = await previewCommonCharge(input(property.id, { method: 'area' }));
    expect(preview.error?.code).toBe('MISSING_AREA');
    expect((preview.error?.details as { unitLabels: string[] }).unitLabels).toHaveLength(UNIT_COUNT);
    expect((await confirmCommonCharge(input(property.id, { method: 'area' }))).error?.code).toBe('MISSING_AREA');
    expect(await chargesOf(org.id)).toEqual([]);
  });

  it('does not reach a property from another org', async () => {
    const { previewCommonCharge, confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { org, property } = await seedBuilding();
    const attacker = await seedOrg(db);
    auth.ctx = { userId: (await seedProfile(db, attacker.id)).id, orgId: attacker.id, role: 'admin' };

    expect((await previewCommonCharge(input(property.id))).error?.code).toBe('NO_UNITS');
    expect((await confirmCommonCharge(input(property.id))).error?.code).toBe('NO_UNITS');
    expect(await chargesOf(org.id)).toEqual([]);
    expect(await chargesOf(attacker.id)).toEqual([]);
  });

  it('refuses to confirm into a closed period without writing', async () => {
    const { confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { org, property } = await seedBuilding();

    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-03', closedBy: auth.ctx.userId });
    expect((await confirmCommonCharge(input(property.id))).error?.code).toBe('PERIOD_CLOSED');

    await db.delete(schema.periodCloses).where(eq(schema.periodCloses.orgId, org.id));
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-04', closedBy: auth.ctx.userId });
    expect((await confirmCommonCharge(input(property.id))).error?.code).toBe('PERIOD_CLOSED');
    expect(await chargesOf(org.id)).toEqual([]);
  });

  it('rejects a due date that is not a real day', async () => {
    const { confirmCommonCharge } = await import('@/app/actions/common-charges');
    const { property } = await seedBuilding();
    expect((await confirmCommonCharge(input(property.id, { due_date: '2026-02-31' }))).error?.code).toBe('VALIDATION_ERROR');
  });

  it('rejects invalid input', async () => {
    const { previewCommonCharge } = await import('@/app/actions/common-charges');
    const result = await previewCommonCharge({ property_id: 'x', description: ' ', total_amount: '10.001', method: 'random', month: '2026-13', due_date: 'tomorrow' } as never);
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});
