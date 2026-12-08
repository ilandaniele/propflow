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
const storage = vi.hoisted(() => ({ files: new Map<string, Buffer>(), deleted: [] as string[] }));
vi.mock('@/lib/auth/guards', () => {
  const guard = async () => {
    if (!auth.allowed) throw new Error('FORBIDDEN');
    return auth.ctx;
  };
  return { requireStaff: vi.fn(guard), requirePayrollStaff: vi.fn(guard), requireAdmin: vi.fn(async () => auth.ctx) };
});
vi.mock('@/lib/storage', () => ({
  uploadFile: vi.fn(async (_bucket: string, path: string, bytes: Buffer) => {
    storage.files.set(path, bytes);
  }),
  deleteImage: vi.fn(async (_bucket: string, path: string) => {
    storage.deleted.push(path);
    storage.files.delete(path);
  }),
  getSignedUrl: vi.fn(async (_bucket: string, path: string) => `https://r2.test/${path}`),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import {
  createCollaborator,
  deletePayrollRecord,
  getPayrollReceiptUrl,
  recordPayroll,
  setCollaboratorActive,
  updateCollaborator,
} from '@/app/actions/payroll';
import { confirmCommonCharge, previewCommonCharge } from '@/app/actions/common-charges';
import { updateExpense } from '@/app/actions/finance';
import { isUniqueViolation } from '@/lib/db/errors';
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
  storage.files.clear();
  storage.deleted.length = 0;
  vi.restoreAllMocks();
});

const PDF = Buffer.from('%PDF-1.7 payroll receipt');
const receiptFile = () => new File([PDF], 'boleta.pdf', { type: 'application/pdf' });

function form(values: Record<string, string | number | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value instanceof File ? value : String(value));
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

const record = (collaboratorId: string, values: Record<string, string | File> = {}) =>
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

  const confirmInput = (propertyId: string, payrollCents: number, overrides: Record<string, unknown> = {}) =>
    input(propertyId, { include_payroll: true, expected_payroll_cents: payrollCents, ...overrides }) as never;

  it('bills the month payroll once per property and period', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);

    const first = await confirmCommonCharge(confirmInput(property.id, 150000));
    expect(first.error).toBeUndefined();
    const [header] = await db.select().from(schema.commonCharges).where(eq(schema.commonCharges.orgId, org.id));
    expect(header).toMatchObject({ payrollCents: 150000, totalAmount: '1800.00' });

    const second = await confirmCommonCharge(confirmInput(property.id, 150000, { description: 'Otra descripcion' }));
    expect(second.error?.code).toBe('PAYROLL_DUPLICATE');
    expect(await db.select().from(schema.commonCharges).where(eq(schema.commonCharges.orgId, org.id))).toHaveLength(1);

    const withoutPayroll = await confirmCommonCharge(input(property.id, { description: 'Sin remuneraciones' }) as never);
    expect(withoutPayroll.error).toBeUndefined();
  });

  it('refuses to confirm when the payroll changed after the preview', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);

    expect((await confirmCommonCharge(confirmInput(property.id, 100000))).error?.code).toBe('PAYROLL_CHANGED');
    expect((await confirmCommonCharge(input(property.id, { include_payroll: true }) as never)).error?.code).toBe('VALIDATION_ERROR');
    expect(await db.select().from(schema.commonCharges).where(eq(schema.commonCharges.orgId, org.id))).toEqual([]);
  });

  it('enforces the one-payroll-per-period rule in the database', async () => {
    const { org, property } = await seedBuilding();
    const row = (description: string, payrollCents: number) => ({
      orgId: org.id, propertyId: property.id, description, totalAmount: '10.00', method: 'equal', period: '2026-03-01', dueDate: '2026-04-10', payrollCents,
    });

    await db.insert(schema.commonCharges).values(row('a', 0));
    await db.insert(schema.commonCharges).values(row('b', 0));
    await db.insert(schema.commonCharges).values(row('c', 500));
    const clash = await db.insert(schema.commonCharges).values(row('d', 700)).then(() => null, (error: unknown) => error);
    expect(isUniqueViolation(clash)).toBe(true);
  });
});

describe('payroll — receipts and failures', () => {
  const documentsOf = (orgId: string) => db.select().from(schema.documents).where(eq(schema.documents.orgId, orgId));

  it('replacing a receipt removes the previous document row and object', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    expect((await record(collaborator.id, { receipt: receiptFile() })).error).toBeUndefined();
    const [first] = await documentsOf(org.id);

    expect((await record(collaborator.id, { gross_amount: '1600', receipt: receiptFile() })).error).toBeUndefined();
    const rows = await documentsOf(org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).not.toBe(first.id);
    expect(storage.deleted).toEqual([first.storagePath]);
    const { records } = await payrollState(org.id);
    expect(records[0].documentId).toBe(rows[0].id);
  });

  it('deleting a record removes its receipt row and object', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id, { receipt: receiptFile() });
    const [document] = await documentsOf(org.id);
    const { records } = await payrollState(org.id);

    expect((await deletePayrollRecord({}, form({ id: records[0].id }))).error).toBeUndefined();
    expect(await documentsOf(org.id)).toEqual([]);
    expect(storage.deleted).toEqual([document.storagePath]);
  });

  it('removes the uploaded receipt when posting fails', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    vi.spyOn(db, 'batch').mockRejectedValueOnce(new Error('boom with Ana Pérez'));

    expect((await record(collaborator.id, { receipt: receiptFile() })).error?.code).toBe('INTERNAL_ERROR');
    expect(storage.files.size).toBe(0);
    expect(storage.deleted).toHaveLength(1);
    expect(await documentsOf(org.id)).toEqual([]);
    expect(await payrollState(org.id)).toEqual({ records: [], expenses: [] });
  });

  it('answers CONFLICT and discards the receipt when the record vanished mid-update', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);
    const realBatch = db.batch.bind(db) as (batch: never) => Promise<unknown>;
    vi.spyOn(db, 'batch').mockImplementationOnce((async (batch: never) => {
      await db.delete(schema.payrollRecords).where(eq(schema.payrollRecords.orgId, org.id));
      return realBatch(batch);
    }) as never);

    expect((await record(collaborator.id, { gross_amount: '1700', receipt: receiptFile() })).error?.code).toBe('CONFLICT');
    expect(await documentsOf(org.id)).toEqual([]);
    expect(storage.files.size).toBe(0);
  });

  it('signs receipt urls only for finance-capable staff', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id, { receipt: receiptFile() });
    const { records } = await payrollState(org.id);

    expect((await getPayrollReceiptUrl({}, form({ id: records[0].id }))).data?.url).toContain('https://r2.test/');
    auth.allowed = false;
    expect((await getPayrollReceiptUrl({}, form({ id: records[0].id }))).error?.code).toBe('UNAUTHORIZED');
  });
});

describe('payroll — linked expense', () => {
  it('cannot be edited from the generic expense form', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);
    const { expenses } = await payrollState(org.id);

    const result = await updateExpense({}, form({ id: expenses[0].id, amount: '1', description: 'tampered' }));
    expect(result.error?.code).toBe('PAYROLL_MANAGED');
    expect((await payrollState(org.id)).expenses[0].amount).toBe('1500.00');
  });

  it('is checked against the closed period of its stored date when re-recording or deleting', async () => {
    const { org, property } = await seedBuilding();
    const collaborator = await createAndFind(property.id);
    await record(collaborator.id);
    const { records, expenses } = await payrollState(org.id);
    await db.update(schema.expenses).set({ incurredOn: '2026-01-15' }).where(eq(schema.expenses.id, expenses[0].id));
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-01', closedBy: auth.ctx.userId });

    expect((await record(collaborator.id, { gross_amount: '1700' })).error?.code).toBe('PERIOD_CLOSED');
    expect((await deletePayrollRecord({}, form({ id: records[0].id }))).error?.code).toBe('PERIOD_CLOSED');
    expect((await payrollState(org.id)).records).toHaveLength(1);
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
