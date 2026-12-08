import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { and, eq, isNotNull } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedContract, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin', staffRole: null as string | null }, allowed: true }));
vi.mock('@/lib/auth/guards', () => ({
  requireStaff: vi.fn(async () => {
    if (!auth.allowed) throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { billFundContribution, createFund, deleteFund, levyFundFee, updateFund } from '@/app/actions/funds';
import { createExpense } from '@/app/actions/finance';
import { listFunds } from '@/lib/funds/queries';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
  dbBox.current = db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  auth.allowed = true;
});

function form(values: Record<string, string | number>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, String(value));
  return data;
}

async function seedBuilding() {
  const org = await seedOrg(db);
  const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  const unitA = await seedUnit(db, org.id, property.id, { label: '101', areaM2: '50' });
  const unitB = await seedUnit(db, org.id, property.id, { label: '102', areaM2: '150' });
  const a = await seedContract(db, org.id, unitA.id, { startDate: '2026-01-01' });
  const b = await seedContract(db, org.id, unitB.id, { startDate: '2026-01-01', endDate: '2026-12-31' });
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };
  return { org, admin, property, a, b };
}

async function createAndFind(propertyId: string, values: Record<string, string | number>) {
  const result = await createFund({}, form({ property_id: propertyId, ...values }));
  expect(result.error).toBeUndefined();
  const [fund] = await db.select().from(schema.funds).where(and(eq(schema.funds.propertyId, propertyId), eq(schema.funds.name, String(values.name))));
  return fund;
}

const fundCharges = (orgId: string) =>
  db.select({ tenantId: schema.charges.tenantId, amount: schema.charges.amount, period: schema.charges.period, dueDate: schema.charges.dueDate, description: schema.charges.description })
    .from(schema.charges)
    .where(and(eq(schema.charges.orgId, orgId), isNotNull(schema.charges.fundBillingId)))
    .orderBy(schema.charges.period, schema.charges.amount);

describe('funds — CRUD', () => {
  it('creates, edits and deletes a fund, storing the percent in basis points', async () => {
    const { property } = await seedBuilding();
    const fund = await createAndFind(property.id, { name: 'Reserva', kind: 'reserve', rule: 'percent', percent: '5.5' });
    expect(fund).toMatchObject({ kind: 'reserve', rule: 'percent', percentBp: 550 });

    expect((await updateFund({}, form({ id: fund.id, name: 'Reserva 2026', kind: 'works', percent: '7' }))).error).toBeUndefined();
    const [updated] = await db.select().from(schema.funds).where(eq(schema.funds.id, fund.id));
    expect(updated).toMatchObject({ name: 'Reserva 2026', kind: 'works', percentBp: 700 });

    expect((await deleteFund({}, form({ id: fund.id }))).error).toBeUndefined();
    expect(await db.select().from(schema.funds).where(eq(schema.funds.id, fund.id))).toHaveLength(0);
  });

  it('validates the contribution rule and rejects duplicate names', async () => {
    const { property } = await seedBuilding();
    expect((await createFund({}, form({ property_id: property.id, name: 'X', kind: 'reserve', rule: 'percent', percent: '' }))).error?.code).toBe('VALIDATION_ERROR');
    expect((await createFund({}, form({ property_id: property.id, name: 'X', kind: 'reserve', rule: 'installments', percent: '5' }))).error?.code).toBe('VALIDATION_ERROR');
    expect((await createFund({}, form({ property_id: property.id, name: 'X', kind: 'bogus', rule: 'installments' }))).error?.code).toBe('VALIDATION_ERROR');

    await createAndFind(property.id, { name: 'Obras', kind: 'works', rule: 'installments' });
    expect((await createFund({}, form({ property_id: property.id, name: 'Obras', kind: 'works', rule: 'installments' }))).error?.code).toBe('CONFLICT');
  });
});

describe('funds — billing', () => {
  it('bills a percent contribution on the month common-expense charges, once', async () => {
    const { org, admin, property, a, b } = await seedBuilding();
    const fund = await createAndFind(property.id, { name: 'Reserva', kind: 'reserve', rule: 'percent', percent: '10' });

    const commonChargeId = crypto.randomUUID();
    await db.insert(schema.commonCharges).values({
      id: commonChargeId, orgId: org.id, propertyId: property.id, description: 'Mantenimiento', totalAmount: '400.00', method: 'equal', period: '2026-03-01', dueDate: '2026-03-10', createdBy: admin.id,
    });
    await db.insert(schema.charges).values([
      { orgId: org.id, contractId: a.contract.id, tenantId: a.tenant.id, period: '2026-03-01', description: 'Mantenimiento', amount: '123.45', dueDate: '2026-03-10', commonChargeId },
      { orgId: org.id, contractId: b.contract.id, tenantId: b.tenant.id, period: '2026-03-01', description: 'Mantenimiento', amount: '276.55', dueDate: '2026-03-10', commonChargeId },
    ]);

    const result = await billFundContribution({}, form({ fund_id: fund.id, month: '2026-03', due_date: '2026-03-15' }));
    expect(result).toEqual({ data: { created: 2, billedAmount: '40.01', unbilledAmount: '0.00' } });
    expect(await fundCharges(org.id)).toEqual([
      { tenantId: a.tenant.id, amount: '12.35', period: '2026-03-01', dueDate: '2026-03-15', description: 'Reserva' },
      { tenantId: b.tenant.id, amount: '27.66', period: '2026-03-01', dueDate: '2026-03-15', description: 'Reserva' },
    ].sort((x, y) => x.amount.localeCompare(y.amount)));

    expect((await billFundContribution({}, form({ fund_id: fund.id, month: '2026-03', due_date: '2026-03-15' }))).error?.code).toBe('DUPLICATE');
    expect((await billFundContribution({}, form({ fund_id: fund.id, month: '2026-04', due_date: '2026-04-15' }))).error?.code).toBe('NOTHING_TO_BILL');
    expect((await deleteFund({}, form({ id: fund.id }))).error?.code).toBe('IN_USE');
  });

  it('levies an extraordinary fee split by area into monthly installments', async () => {
    const { org, property, a, b } = await seedBuilding();
    const fund = await createAndFind(property.id, { name: 'Ascensor', kind: 'works', rule: 'installments' });

    const result = await levyFundFee({}, form({
      fund_id: fund.id, description: 'Ascensor', total_amount: '1000.00', installments: 3, start_month: '2026-11', due_day: 5, method: 'area',
    }));
    expect(result.error).toBeUndefined();

    const rows = await fundCharges(org.id);
    const byTenant = (tenantId: string) => rows.filter((row) => row.tenantId === tenantId);
    expect(byTenant(a.tenant.id).map((row) => [row.period, row.amount, row.dueDate, row.description])).toEqual([
      ['2026-11-01', '83.34', '2026-11-05', 'Ascensor (1/3)'],
      ['2026-12-01', '83.33', '2026-12-05', 'Ascensor (2/3)'],
      ['2027-01-01', '83.33', '2027-01-05', 'Ascensor (3/3)'],
    ]);
    expect(byTenant(b.tenant.id).map((row) => row.amount)).toEqual(['250.00', '250.00']);
    expect(result.data).toEqual({ created: 5, billedAmount: '750.00', unbilledAmount: '250.00' });

    const [billing] = await db.select().from(schema.fundBillings).where(eq(schema.fundBillings.fundId, fund.id));
    expect(billing).toMatchObject({ kind: 'fee', installments: 3, totalCents: 75_000, method: 'area', period: '2026-11-01' });
  });

  it('rejects billing that does not match the fund rule or hits a closed period', async () => {
    const { org, admin, property } = await seedBuilding();
    const percentFund = await createAndFind(property.id, { name: 'Reserva', kind: 'reserve', rule: 'percent', percent: '10' });
    const feeFund = await createAndFind(property.id, { name: 'Obras', kind: 'works', rule: 'installments' });
    const fee = { description: 'Techo', total_amount: '300', installments: 2, start_month: '2026-05', due_day: 5, method: 'equal' };

    expect((await levyFundFee({}, form({ fund_id: percentFund.id, ...fee }))).error?.code).toBe('WRONG_RULE');
    expect((await billFundContribution({}, form({ fund_id: feeFund.id, month: '2026-05', due_date: '2026-05-10' }))).error?.code).toBe('WRONG_RULE');

    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-06', closedBy: admin.id });
    expect((await levyFundFee({}, form({ fund_id: feeFund.id, ...fee }))).error?.code).toBe('PERIOD_CLOSED');
    expect(await fundCharges(org.id)).toHaveLength(0);
  });
});

describe('funds — expenses and balance report', () => {
  it('imputes expenses to a fund and reports collected minus spent', async () => {
    const { org, property, a, b } = await seedBuilding();
    const fund = await createAndFind(property.id, { name: 'Obras', kind: 'works', rule: 'installments' });
    await levyFundFee({}, form({ fund_id: fund.id, description: 'Fachada', total_amount: '200.00', installments: 1, start_month: '2026-02', due_day: 10, method: 'equal' }));

    await db.insert(schema.payments).values([
      { orgId: org.id, contractId: a.contract.id, tenantId: a.tenant.id, amount: '100.00', paidAt: '2026-02-08', status: 'approved' },
      { orgId: org.id, contractId: b.contract.id, tenantId: b.tenant.id, amount: '60.00', paidAt: '2026-02-08', status: 'approved' },
      { orgId: org.id, contractId: b.contract.id, tenantId: b.tenant.id, amount: '40.00', paidAt: '2026-02-09', status: 'pending' },
    ]);

    const expense = await createExpense({}, form({ description: 'Pintura', amount: '70.50', incurred_on: '2026-02-20', kind: 'extraordinary', currency: 'PEN', fund_id: fund.id }));
    expect(expense.error).toBeUndefined();

    const { items, total } = await listFunds(org.id, 1);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({ id: fund.id, propertyName: property.name, billedCents: 20_000, collectedCents: 16_000, spentCents: 7_050, balanceCents: 8_950 });
  });
});

describe('funds — access control', () => {
  it('denies callers without finance write access', async () => {
    const { property } = await seedBuilding();
    const fund = await createAndFind(property.id, { name: 'Reserva', kind: 'reserve', rule: 'percent', percent: '10' });
    auth.allowed = false;

    expect((await createFund({}, form({ property_id: property.id, name: 'Y', kind: 'reserve', rule: 'installments' }))).error?.code).toBe('UNAUTHORIZED');
    expect((await updateFund({}, form({ id: fund.id, name: 'Z', kind: 'reserve', percent: '1' }))).error?.code).toBe('UNAUTHORIZED');
    expect((await deleteFund({}, form({ id: fund.id }))).error?.code).toBe('UNAUTHORIZED');
    expect((await billFundContribution({}, form({ fund_id: fund.id, month: '2026-03', due_date: '2026-03-15' }))).error?.code).toBe('UNAUTHORIZED');
    expect(await db.select().from(schema.funds).where(eq(schema.funds.id, fund.id))).toHaveLength(1);
  });

  it('never touches another org fund, property or expense link', async () => {
    const victim = await seedBuilding();
    const victimFund = await createAndFind(victim.property.id, { name: 'Reserva', kind: 'reserve', rule: 'percent', percent: '10' });
    const attacker = await seedBuilding();

    expect((await createFund({}, form({ property_id: victim.property.id, name: 'Hijack', kind: 'reserve', rule: 'installments' }))).error?.code).toBe('NOT_FOUND');
    expect((await updateFund({}, form({ id: victimFund.id, name: 'Hijack', kind: 'reserve', percent: '1' }))).error?.code).toBe('NOT_FOUND');
    expect((await deleteFund({}, form({ id: victimFund.id }))).error?.code).toBe('NOT_FOUND');
    expect((await billFundContribution({}, form({ fund_id: victimFund.id, month: '2026-03', due_date: '2026-03-15' }))).error?.code).toBe('NOT_FOUND');
    expect((await levyFundFee({}, form({ fund_id: victimFund.id, description: 'X', total_amount: '10', installments: 1, start_month: '2026-03', due_day: 1, method: 'equal' }))).error?.code).toBe('NOT_FOUND');
    expect((await createExpense({}, form({ description: 'X', amount: '1', incurred_on: '2026-03-01', kind: 'ordinary', currency: 'PEN', fund_id: victimFund.id }))).error?.code).toBe('NOT_FOUND');

    const [unchanged] = await db.select().from(schema.funds).where(eq(schema.funds.id, victimFund.id));
    expect(unchanged).toMatchObject({ name: 'Reserva', percentBp: 1000 });
    expect((await listFunds(attacker.org.id, 1)).total).toBe(0);
  });
});
