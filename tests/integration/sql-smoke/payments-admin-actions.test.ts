import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const state = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' }, scheduled: [] as Promise<unknown>[] }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: vi.fn(async () => state.ctx), requireTenant: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: () => ({ success: true }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'cf-ray': 'ray-smoke' }) }));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (run: () => Promise<unknown>) => { state.scheduled.push(run()); },
}));
vi.mock('@/lib/notifications/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/email')>()),
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import { sendEmail } from '@/lib/notifications/email';
import { approvePayments, createPayment } from '@/app/actions/payments';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  vi.mocked(sendEmail).mockClear();
  state.scheduled = [];
});

async function seedAdminOrg(name: string) {
  const org = await seedOrg(db, { name });
  const admin = await seedProfile(db, org.id, { role: 'admin', email: `${name}@example.com` });
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id, { label: '301' });
  const { tenant, contract } = await seedContract(db, org.id, unit.id);
  return { org, admin, tenant, contract };
}

async function seedPayment(orgId: string, contractId: string, tenantId: string, overrides: Partial<typeof schema.payments.$inferInsert> = {}) {
  const [row] = await db.insert(schema.payments).values({
    id: crypto.randomUUID(), orgId, contractId, tenantId, amount: '100.00', paidAt: '2026-11-05', status: 'pending',
    createdAt: new Date(), updatedAt: new Date(), ...overrides,
  }).returning();
  return row;
}

function idsForm(ids: string[]) {
  const form = new FormData();
  for (const id of ids) form.append('payment_ids', id);
  return form;
}

function paymentForm(contractId: string, fields: Record<string, string> = {}) {
  const form = new FormData();
  form.set('contract_id', contractId);
  form.set('amount', '850');
  form.set('paid_at', '2026-11-05');
  form.set('method', 'cash');
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

const statusOf = async (id: string) => (await db.select().from(schema.payments).where(eq(schema.payments.id, id)))[0];
const settle = () => Promise.all(state.scheduled);

describe('approvePayments (real SQL)', () => {
  it('approves every selected payment in one call and notifies each tenant once', async () => {
    const a = await seedAdminOrg('bulk-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    const pending = await seedPayment(a.org.id, a.contract.id, a.tenant.id);
    const review = await seedPayment(a.org.id, a.contract.id, a.tenant.id, { status: 'under_review' });
    await db.update(schema.tenants).set({ email: 'tenant@example.com' }).where(eq(schema.tenants.id, a.tenant.id));

    const result = await approvePayments({}, idsForm([pending.id, review.id]));
    await settle();

    expect(result.error).toBeUndefined();
    for (const id of [pending.id, review.id]) {
      const row = await statusOf(id);
      expect(row.status).toBe('approved');
      expect(row.approvedBy).toBe(a.admin.id);
      expect(row.approvedAt).toBeTruthy();
    }
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('ignores ids from another org and never changes them', async () => {
    const a = await seedAdminOrg('cross-a');
    const b = await seedAdminOrg('cross-b');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    const mine = await seedPayment(a.org.id, a.contract.id, a.tenant.id);
    const theirs = await seedPayment(b.org.id, b.contract.id, b.tenant.id);

    const result = await approvePayments({}, idsForm([mine.id, theirs.id]));
    await settle();

    expect(result.error).toBeUndefined();
    expect((await statusOf(mine.id)).status).toBe('approved');
    expect((await statusOf(theirs.id)).status).toBe('pending');
  });

  it('returns NOT_FOUND when every id belongs to another org', async () => {
    const a = await seedAdminOrg('only-a');
    const b = await seedAdminOrg('only-b');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    const theirs = await seedPayment(b.org.id, b.contract.id, b.tenant.id);

    expect((await approvePayments({}, idsForm([theirs.id]))).error?.code).toBe('NOT_FOUND');
    expect((await statusOf(theirs.id)).status).toBe('pending');
    expect(state.scheduled).toHaveLength(0);
  });

  it('rejects a malformed or empty selection', async () => {
    const a = await seedAdminOrg('invalid-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };

    expect((await approvePayments({}, idsForm([]))).error?.code).toBe('VALIDATION_ERROR');
    expect((await approvePayments({}, idsForm(['nope']))).error?.code).toBe('VALIDATION_ERROR');
  });

  it('skips already approved payments and notifies only the ones that changed', async () => {
    const a = await seedAdminOrg('skip-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    const done = await seedPayment(a.org.id, a.contract.id, a.tenant.id, { status: 'approved' });
    const pending = await seedPayment(a.org.id, a.contract.id, a.tenant.id);
    await db.update(schema.tenants).set({ email: 'tenant@example.com' }).where(eq(schema.tenants.id, a.tenant.id));

    expect((await approvePayments({}, idsForm([done.id, pending.id]))).error).toBeUndefined();
    await settle();
    expect(sendEmail).toHaveBeenCalledTimes(1);

    expect((await approvePayments({}, idsForm([done.id, pending.id]))).error?.code).toBe('CONFLICT');
  });

  it('refuses the whole batch when one payment sits in a closed period', async () => {
    const a = await seedAdminOrg('closed-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    await db.insert(schema.periodCloses).values({ id: crypto.randomUUID(), orgId: a.org.id, period: '2026-09', closedBy: a.admin.id, closedAt: new Date() });
    const open = await seedPayment(a.org.id, a.contract.id, a.tenant.id);
    const closed = await seedPayment(a.org.id, a.contract.id, a.tenant.id, { paidAt: '2026-09-10' });

    expect((await approvePayments({}, idsForm([open.id, closed.id]))).error?.code).toBe('PERIOD_CLOSED');
    expect((await statusOf(open.id)).status).toBe('pending');
    expect((await statusOf(closed.id)).status).toBe('pending');
  });

  it('stays under the D1 bound-parameter limit with 150 ids', async () => {
    const a = await seedAdminOrg('many-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    const rows = [];
    for (let i = 0; i < 150; i++) rows.push(await seedPayment(a.org.id, a.contract.id, a.tenant.id));
    const ids = rows.map((r) => r.id);

    expect((await approvePayments({}, idsForm(ids))).error).toBeUndefined();
    await settle();

    const approved = await db.select({ id: schema.payments.id }).from(schema.payments)
      .where(eq(schema.payments.status, 'approved'));
    expect(approved.filter((row) => ids.includes(row.id))).toHaveLength(150);
  });
});

describe('createPayment (real SQL)', () => {
  it('inserts an approved payment with tenant derived from the contract', async () => {
    const a = await seedAdminOrg('create-a');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    await db.update(schema.tenants).set({ email: 'tenant@example.com' }).where(eq(schema.tenants.id, a.tenant.id));

    const result = await createPayment({}, paymentForm(a.contract.id, { reference: 'OP-123' }));
    await settle();

    expect(result.error).toBeUndefined();
    const [row] = await db.select().from(schema.payments).where(eq(schema.payments.contractId, a.contract.id));
    expect(row).toMatchObject({
      orgId: a.org.id, tenantId: a.tenant.id, amount: '850', method: 'cash', reference: 'OP-123',
      status: 'approved', approvedBy: a.admin.id,
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('rejects a contract from another org and inserts nothing', async () => {
    const a = await seedAdminOrg('create-own');
    const b = await seedAdminOrg('create-foreign');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };

    expect((await createPayment({}, paymentForm(b.contract.id))).error?.code).toBe('NOT_FOUND');
    expect(await db.select().from(schema.payments).where(eq(schema.payments.contractId, b.contract.id))).toHaveLength(0);
    expect(state.scheduled).toHaveLength(0);
  });

  it('ignores a tenant_id smuggled in the form', async () => {
    const a = await seedAdminOrg('smuggle-a');
    const b = await seedAdminOrg('smuggle-b');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };

    expect((await createPayment({}, paymentForm(a.contract.id, { tenant_id: b.tenant.id }))).error).toBeUndefined();
    const [row] = await db.select().from(schema.payments).where(eq(schema.payments.contractId, a.contract.id));
    expect(row.tenantId).toBe(a.tenant.id);
  });

  it('validates the input and refuses a closed period', async () => {
    const a = await seedAdminOrg('create-invalid');
    state.ctx = { userId: a.admin.id, orgId: a.org.id, role: 'admin' };
    await db.insert(schema.periodCloses).values({ id: crypto.randomUUID(), orgId: a.org.id, period: '2026-08', closedBy: a.admin.id, closedAt: new Date() });

    expect((await createPayment({}, paymentForm(a.contract.id, { amount: '-5' }))).error?.code).toBe('VALIDATION_ERROR');
    expect((await createPayment({}, paymentForm('nope'))).error?.code).toBe('VALIDATION_ERROR');
    expect((await createPayment({}, paymentForm(a.contract.id, { paid_at: '2026-08-15' }))).error?.code).toBe('PERIOD_CLOSED');
    expect(await db.select().from(schema.payments).where(eq(schema.payments.contractId, a.contract.id))).toHaveLength(0);
  });
});
