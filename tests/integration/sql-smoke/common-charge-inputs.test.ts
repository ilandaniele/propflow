import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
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

async function seedAdminOrg() {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id);
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'admin' };
  const property = await seedProperty(db, org.id);
  return { org, property };
}

type ExpenseRow = typeof schema.expenses.$inferInsert;
const expense = (orgId: string, propertyId: string, overrides: Partial<ExpenseRow> = {}): ExpenseRow => ({
  orgId,
  propertyId,
  amount: '100.00',
  description: 'Gasto',
  incurredOn: '2026-03-15',
  ...overrides,
});

describe('month expenses for common charges (real SQL)', () => {
  it('sums only ordinary building-wide base-currency expenses of the month, by category', async () => {
    const { loadMonthExpenses } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const otherProperty = await seedProperty(db, org.id);
    const unit = await seedUnit(db, org.id, property.id);
    const [luz, mantenimiento] = await db.insert(schema.expenseCategories)
      .values([{ orgId: org.id, name: 'Luz' }, { orgId: org.id, name: 'Mantenimiento' }])
      .returning();
    const [fund] = await db.insert(schema.funds)
      .values({ orgId: org.id, propertyId: property.id, name: 'Reserva', kind: 'reserve', rule: 'installments' })
      .returning();

    for (const row of [
      expense(org.id, property.id, { categoryId: luz.id, amount: '120.10', incurredOn: '2026-03-01' }),
      expense(org.id, property.id, { categoryId: luz.id, amount: '30.05', incurredOn: '2026-03-31' }),
      expense(org.id, property.id, { categoryId: mantenimiento.id, amount: '450.00' }),
      expense(org.id, property.id, { amount: '20.00' }),
      expense(org.id, property.id, { categoryId: luz.id, amount: '99.00', currency: 'USD' }),
      expense(org.id, property.id, { categoryId: luz.id, unitId: unit.id }),
      expense(org.id, property.id, { categoryId: luz.id, fundId: fund.id }),
      expense(org.id, property.id, { categoryId: luz.id, kind: 'extraordinary' }),
      expense(org.id, property.id, { categoryId: luz.id, incurredOn: '2026-02-28' }),
      expense(org.id, property.id, { categoryId: luz.id, incurredOn: '2026-04-01' }),
      expense(org.id, otherProperty.id, { categoryId: luz.id }),
    ]) await db.insert(schema.expenses).values(row);

    const result = await loadMonthExpenses({ property_id: property.id, month: '2026-03' });
    expect(result).toEqual({
      data: {
        categories: [
          { categoryId: mantenimiento.id, name: 'Mantenimiento', cents: 45000 },
          { categoryId: luz.id, name: 'Luz', cents: 15015 },
          { categoryId: null, name: null, cents: 2000 },
        ],
        foreignCount: 1,
      },
    });
  });

  it('leaves out payroll expenses, which a common charge adds through payroll_cents', async () => {
    const { loadMonthExpenses } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const [luz] = await db.insert(schema.expenseCategories).values({ orgId: org.id, name: 'Luz' }).returning();
    const [remuneraciones] = await db.insert(schema.expenseCategories).values({ orgId: org.id, name: 'Remuneraciones' }).returning();
    const [payrollExpense] = await db.insert(schema.expenses)
      .values(expense(org.id, property.id, { categoryId: remuneraciones.id, amount: '1500.00', incurredOn: '2026-03-01' }))
      .returning();
    await db.insert(schema.expenses).values(expense(org.id, property.id, { categoryId: luz.id, amount: '80.00' }));
    const [collaborator] = await db.insert(schema.payrollCollaborators)
      .values({ orgId: org.id, propertyId: property.id, fullName: 'Ana Pérez', position: 'Conserje', startDate: '2026-01-15', baseSalary: '1500.00' })
      .returning();
    await db.insert(schema.payrollRecords)
      .values({ orgId: org.id, collaboratorId: collaborator.id, period: '2026-03', grossAmount: '1500.00', totalAmount: '1500.00', expenseId: payrollExpense.id });

    const result = await loadMonthExpenses({ property_id: property.id, month: '2026-03' });
    expect(result).toEqual({ data: { categories: [{ categoryId: luz.id, name: 'Luz', cents: 8000 }], foreignCount: 0 } });
  });

  it('never reads another org expenses (cross-org)', async () => {
    const { loadMonthExpenses } = await import('@/app/actions/common-charge-inputs');
    const victim = await seedAdminOrg();
    await db.insert(schema.expenses).values(expense(victim.org.id, victim.property.id));
    await seedAdminOrg();

    const result = await loadMonthExpenses({ property_id: victim.property.id, month: '2026-03' });
    expect(result).toEqual({ data: { categories: [], foreignCount: 0 } });
  });

  it('rejects malformed input', async () => {
    const { loadMonthExpenses } = await import('@/app/actions/common-charge-inputs');
    await seedAdminOrg();
    const result = await loadMonthExpenses({ property_id: 'not-a-uuid', month: '2026-13' });
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('unit coefficients (real SQL)', () => {
  it('saves and clears m², then area mode prorates with the saved coefficients', async () => {
    const { loadUnitAreas, updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const { previewCommonCharge } = await import('@/app/actions/common-charges');
    const { property, org } = await seedAdminOrg();
    const small = await seedUnit(db, org.id, property.id, { label: 'Dpto 2', areaM2: null });
    const big = await seedUnit(db, org.id, property.id, { label: 'Dpto 10', areaM2: '99' });
    await seedContract(db, org.id, small.id);
    await seedContract(db, org.id, big.id);

    const previewInput = { property_id: property.id, description: 'Gastos comunes', total_amount: '1000', method: 'area', month: '2026-03', due_date: '2026-04-10' };
    expect((await previewCommonCharge(previewInput)).error?.code).toBe('MISSING_AREA');

    const saved = await updateUnitAreas({ property_id: property.id, units: [{ unit_id: small.id, area_m2: 25 }, { unit_id: big.id, area_m2: 75 }] });
    expect(saved).toEqual({ data: { saved: 2 } });
    expect((await loadUnitAreas({ property_id: property.id })).data).toEqual([
      { unitId: small.id, label: 'Dpto 2', areaM2: '25' },
      { unitId: big.id, label: 'Dpto 10', areaM2: '75' },
    ]);

    const preview = await previewCommonCharge(previewInput);
    expect(preview.data?.rows.map((row) => [row.label, row.amount])).toEqual([['Dpto 2', '250.00'], ['Dpto 10', '750.00']]);

    await updateUnitAreas({ property_id: property.id, units: [{ unit_id: big.id, area_m2: null }] });
    const [cleared] = await db.select({ areaM2: schema.units.areaM2 }).from(schema.units).where(eq(schema.units.id, big.id));
    expect(cleared.areaM2).toBeNull();
  });

  it('refuses units of another org or property without writing (cross-org)', async () => {
    const { loadUnitAreas, updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const victim = await seedAdminOrg();
    const victimUnit = await seedUnit(db, victim.org.id, victim.property.id, { areaM2: '40' });
    const attacker = await seedAdminOrg();
    const ownUnit = await seedUnit(db, attacker.org.id, attacker.property.id);

    expect((await loadUnitAreas({ property_id: victim.property.id })).data).toEqual([]);
    const crossOrg = await updateUnitAreas({ property_id: victim.property.id, units: [{ unit_id: victimUnit.id, area_m2: 1 }] });
    expect(crossOrg.error?.code).toBe('NOT_FOUND');
    const mixed = await updateUnitAreas({
      property_id: attacker.property.id,
      units: [{ unit_id: ownUnit.id, area_m2: 10 }, { unit_id: victimUnit.id, area_m2: 1 }],
    });
    expect(mixed.error?.code).toBe('NOT_FOUND');

    const rows = await db.select({ id: schema.units.id, areaM2: schema.units.areaM2 }).from(schema.units)
      .where(eq(schema.units.id, victimUnit.id));
    expect(rows).toEqual([{ id: victimUnit.id, areaM2: '40' }]);
    const [own] = await db.select({ areaM2: schema.units.areaM2 }).from(schema.units).where(eq(schema.units.id, ownUnit.id));
    expect(own.areaM2).not.toBe('10');
  });

  it('refuses a unit of another property in the same org without writing', async () => {
    const { updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const otherProperty = await seedProperty(db, org.id);
    const ownUnit = await seedUnit(db, org.id, property.id, { areaM2: '10' });
    const foreignUnit = await seedUnit(db, org.id, otherProperty.id, { areaM2: '40' });

    const result = await updateUnitAreas({
      property_id: property.id,
      units: [{ unit_id: ownUnit.id, area_m2: 20 }, { unit_id: foreignUnit.id, area_m2: 1 }],
    });
    expect(result.error?.code).toBe('NOT_FOUND');
    const rows = await db.select({ id: schema.units.id, areaM2: schema.units.areaM2 }).from(schema.units)
      .where(inArray(schema.units.id, [ownUnit.id, foreignUnit.id]));
    expect(Object.fromEntries(rows.map((row) => [row.id, row.areaM2]))).toEqual({ [ownUnit.id]: '10', [foreignUnit.id]: '40' });
  });

  it('saves more units than one D1 statement can bind, all or nothing', async () => {
    const { updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const other = await seedProperty(db, org.id);
    const buildingUnits = [];
    for (let index = 1; index <= 150; index += 1) buildingUnits.push(await seedUnit(db, org.id, property.id, { label: `Dpto ${index}`, areaM2: null }));
    const foreignUnit = await seedUnit(db, org.id, other.id, { areaM2: '40' });
    const areaOfUnit = async (id: string) => (await db.select({ areaM2: schema.units.areaM2 }).from(schema.units).where(eq(schema.units.id, id)))[0].areaM2;

    const refused = await updateUnitAreas({
      property_id: property.id,
      units: [...buildingUnits.map((unit) => ({ unit_id: unit.id, area_m2: 30 })), { unit_id: foreignUnit.id, area_m2: 1 }],
    });
    expect(refused.error?.code).toBe('NOT_FOUND');
    expect(await areaOfUnit(buildingUnits[0].id)).toBeNull();
    expect(await areaOfUnit(foreignUnit.id)).toBe('40');

    const saved = await updateUnitAreas({ property_id: property.id, units: buildingUnits.map((unit) => ({ unit_id: unit.id, area_m2: 30 })) });
    expect(saved).toEqual({ data: { saved: 150 } });
    const areas = await db.select({ areaM2: schema.units.areaM2 }).from(schema.units).where(eq(schema.units.propertyId, property.id));
    expect(areas).toHaveLength(150);
    expect(areas.every((row) => row.areaM2 === '30')).toBe(true);
  });

  it('records the update in the activity log with the property id', async () => {
    const { updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const unit = await seedUnit(db, org.id, property.id);

    await updateUnitAreas({ property_id: property.id, units: [{ unit_id: unit.id, area_m2: 55 }] });
    const events = await db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, org.id));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: 'unit_areas_updated', module: 'charges', resourceType: 'property', resourceId: property.id, summary: 'units: 1' });
  });

  it('rejects negative, duplicate or overly precise areas', async () => {
    const { updateUnitAreas } = await import('@/app/actions/common-charge-inputs');
    const { org, property } = await seedAdminOrg();
    const unit = await seedUnit(db, org.id, property.id);
    for (const units of [
      [{ unit_id: unit.id, area_m2: -1 }],
      [{ unit_id: unit.id, area_m2: 10.123 }],
      [{ unit_id: unit.id, area_m2: 10 }, { unit_id: unit.id, area_m2: 11 }],
    ]) {
      expect((await updateUnitAreas({ property_id: property.id, units })).error?.code).toBe('VALIDATION_ERROR');
    }
  });
});
