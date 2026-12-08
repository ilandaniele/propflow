import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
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
  requireAdmin: vi.fn(async () => auth.ctx),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import {
  createCollaborator,
  deletePayrollRecord,
  recordPayroll,
  setCollaboratorActive,
  updateCollaborator,
} from '@/app/actions/payroll';
import { previewCommonCharge } from '@/app/actions/common-charges';
import { listCollaborators } from '@/lib/payroll/queries';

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
  const unitA = await seedUnit(db, org.id, property.id, { label: '101' });
  const unitB = await seedUnit(db, org.id, property.id, { label: '102' });
  await seedContract(db, org.id, unitA.id, { startDate: '2026-01-01' });
  await seedContract(db, org.id, unitB.id, { startDate: '2026-01-01' });
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };
  return { org, property };
}

async function createAndFind(propertyId: string, overrides: Record<string, string> = {}) {
  const values = { property_id: propertyId, full_name: 'Ana Pérez', position: 'Conserje', start_date: '2026-01-15', base_salary: '1500', currency: 'PEN', ...overrides };
  expect((await createCollaborator({}, form(values))).error).toBeUndefined();
  const [row] = await db.select().from(schema.payrollCollaborators)
    .where(and(eq(schema.payrollCollaborators.propertyId, propertyId), eq(schema.payrollCollaborators.fullName, values.full_name)));
  return row;
}

const record = (collaboratorId: string, values: Record<string, string> = {}) =>
  recordPayroll({}, form({ collaborator_id: collaboratorId, period: '2026-03', gross_amount: '1500', ...values }));

const payrollState = async (orgId: string) => {
  const records = await db.select().from(schema.payrollRecords).where(eq(schema.payrollRecords.orgId, orgId));
  const expenses = await db
    .select({ id: schema.expenses.id, amount: schema.expenses.amount, category: schema.expenseCategories.name, incurredOn: schema.expenses.incurredOn })
    .from(schema.expenses)
    .leftJoin(schema.expenseCategories, eq(schema.expenseCategories.id, schema.expenses.categoryId))
    .where(eq(schema.expenses.orgId, orgId));
  return { records, expenses };
};

describe('payroll — collaborators', () => {
  it('creates, edits and deactivates a collaborator', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id, { document_number: '12345678' });
    expect(collaborator).toMatchObject({ orgId: org.id, baseSalary: '1500.00', currency: 'PEN', active: true, documentNumber: '12345678' });

    const update = form({ id: collaborator.id, full_name: 'Ana Pérez', position: 'Administradora', start_date: '2026-01-15', base_salary: '1800.5', currency: 'PEN' });
    expect((await updateCollaborator({}, update)).error).toBeUndefined();
    expect((await setCollaboratorActive({}, form({ id: collaborator.id, active: 'false' }))).error).toBeUndefined();

    const [row] = await db.select().from(schema.payrollCollaborators).where(eq(schema.payrollCollaborators.id, collaborator.id));
    expect(row).toMatchObject({ position: 'Administradora', baseSalary: '1800.50', active: false, documentNumber: null });
    expect((await record(collaborator.id)).error?.code).toBe('INACTIVE');
  });

  it('lists collaborators with the month record in one page', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await createAndFind(property.id, { full_name: 'Bruno Díaz' });
    await record(collaborator.id, { bonuses: '100' });

    const page = await listCollaborators(org.id, '2026-03', 1);
    expect(page.total).toBe(2);
    expect(page.items.map((item) => [item.fullName, item.totalAmount])).toEqual([['Ana Pérez', '1600.00'], ['Bruno Díaz', null]]);
  });
});

describe('payroll — posting', () => {
  it('posts one expense per collaborator and month, updating it on a second record', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);

    expect((await record(collaborator.id, { bonuses: '200', deductions: '50.5' })).error).toBeUndefined();
    const first = await payrollState(org.id);
    expect(first.records).toHaveLength(1);
    expect(first.records[0]).toMatchObject({ totalAmount: '1649.50', period: '2026-03' });
    expect(first.expenses).toEqual([expect.objectContaining({ amount: '1649.50', category: 'Remuneraciones', incurredOn: '2026-03-01' })]);

    expect((await record(collaborator.id, { gross_amount: '1700', paid_on: '2026-03-31' })).error).toBeUndefined();
    const second = await payrollState(org.id);
    expect(second.records).toHaveLength(1);
    expect(second.records[0]).toMatchObject({ totalAmount: '1700.00', paidOn: '2026-03-31', expenseId: first.expenses[0].id });
    expect(second.expenses).toEqual([expect.objectContaining({ id: first.expenses[0].id, amount: '1700.00' })]);
  });

  it('deleting a record removes its expense', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);
    const { records } = await payrollState(org.id);

    expect((await deletePayrollRecord({}, form({ id: records[0].id }))).error).toBeUndefined();
    expect(await payrollState(org.id)).toEqual({ records: [], expenses: [] });
  });
});

describe('payroll — common charge proration', () => {
  const input = (propertyId: string, overrides: Record<string, unknown> = {}) => ({
    property_id: propertyId,
    description: 'Gastos comunes',
    total_amount: '300',
    method: 'equal',
    month: '2026-03',
    due_date: '2026-04-10',
    ...overrides,
  });

  it('adds the month payroll to the split only when asked', async () => {
    const { property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id, { gross_amount: '1000.01' });

    const without = await previewCommonCharge(input(property.id) as never);
    expect(without.data).toMatchObject({ payrollAmount: '0.00', totalAmount: '300.00' });

    const withPayroll = await previewCommonCharge(input(property.id, { include_payroll: true }) as never);
    expect(withPayroll.data).toMatchObject({ payrollAmount: '1000.01', totalAmount: '1300.01', billedAmount: '1300.01' });
    expect(withPayroll.data?.rows.map((row) => row.amount)).toEqual(['650.01', '650.00']);
  });

  it('accepts a zero manual total when payroll covers it, and blocks foreign-currency payroll', async () => {
    const { property } = await seedBuilding();
    const pen = await createAndFind(property.id);
    await record(pen.id);
    expect((await previewCommonCharge(input(property.id, { total_amount: '0', include_payroll: true }) as never)).data?.totalAmount).toBe('1500.00');
    expect((await previewCommonCharge(input(property.id, { total_amount: '0' }) as never)).error?.code).toBe('INVALID_TOTAL');

    const usd = await createAndFind(property.id, { full_name: 'John Doe', currency: 'USD' });
    await record(usd.id, { gross_amount: '500' });
    expect((await previewCommonCharge(input(property.id, { include_payroll: true }) as never)).error?.code).toBe('PAYROLL_CURRENCY');
  });
});

describe('payroll — access', () => {
  it('rejects cross-org collaborators, properties and records', async () => {
    const { property: otherProperty } = await seedBuilding();
    const foreign = await createAndFind(otherProperty.id);
    await record(foreign.id);
    const [foreignRecord] = await db.select().from(schema.payrollRecords).where(eq(schema.payrollRecords.collaboratorId, foreign.id));

    await seedBuilding();
    expect((await record(foreign.id, { gross_amount: '1' })).error?.code).toBe('NOT_FOUND');
    expect((await setCollaboratorActive({}, form({ id: foreign.id, active: 'false' }))).error?.code).toBe('NOT_FOUND');
    expect((await deletePayrollRecord({}, form({ id: foreignRecord.id }))).error?.code).toBe('NOT_FOUND');
    const create = form({ property_id: otherProperty.id, full_name: 'X', position: 'Y', start_date: '2026-01-01', base_salary: '1', currency: 'PEN' });
    expect((await createCollaborator({}, create)).error?.code).toBe('NOT_FOUND');

    const [untouched] = await db.select().from(schema.payrollRecords).where(eq(schema.payrollRecords.id, foreignRecord.id));
    expect(untouched).toMatchObject({ totalAmount: '1500.00' });
  });

  it('returns UNAUTHORIZED when the finance guard rejects', async () => {
    const { property } = await seedBuilding();
    auth.allowed = false;
    expect((await createCollaborator({}, form({ property_id: property.id }))).error?.code).toBe('UNAUTHORIZED');
  });
});
