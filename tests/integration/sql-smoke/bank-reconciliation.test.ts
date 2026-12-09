import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';
import { chunk, rowsPerInsert } from '@/lib/db/batch';
import { buildXlsx, buildZip } from '../../fixtures/xlsx';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' }, bulkAllowed: true, beforeUpdate: null as null | (() => Promise<void>) }));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => {
    if (auth.ctx.role !== 'admin') throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn(() => ({ success: true })),
  bankBulkRateLimit: vi.fn(async () => ({ success: auth.bulkAllowed, retryAfterMs: 0 })),
}));
vi.mock('@/lib/receipts/receipt-notice', () => ({ scheduleReceiptNotices: vi.fn(async () => undefined) }));
vi.mock('@/lib/period-close/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/period-close/queries')>();
  return {
    ...actual,
    findClosedPeriods: async (...args: Parameters<typeof actual.findClosedPeriods>) => {
      await auth.beforeUpdate?.();
      return actual.findClosedPeriods(...args);
    },
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}));
vi.mock('@/lib/notifications/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/email')>()),
  sendEmail: vi.fn(async () => ({ success: true })),
}));

import {
  autoMatchBankStatement,
  createPaymentFromBankLine,
  importBankStatement,
  matchBankLine,
  setBankLineIgnored,
} from '@/app/actions/bank-reconciliation';
import { listBankLines, openPaymentCandidates } from '@/lib/bank/reconciliation';
import { scheduleReceiptNotices } from '@/lib/receipts/receipt-notice';
import { log } from '@/lib/log';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

beforeEach(() => {
  auth.bulkAllowed = true;
  auth.beforeUpdate = null;
  vi.mocked(scheduleReceiptNotices).mockClear();
});

afterAll(async () => {
  await smoke.close();
});

function form(values: Record<string, string | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const STATEMENT = [
  'Fecha,Descripcion,Referencia,Monto',
  '05/03/2026,TRANSF JUAN PEREZ,OP-1,1200.00',
  '06/03/2026,DEPOSITO VARIOS,,350.00',
  '07/03/2026,COMISION,,-5.00',
].join('\n');

const upload = (text = STATEMENT) => importBankStatement(null, form({ file: new File([text], 'marzo.csv', { type: 'text/csv' }) }));

async function seedAdmin(paidAt = '2026-01-15') {
  const org = await seedOrg(db);
  const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  const [unit] = await db.insert(schema.units).values({ orgId: org.id, propertyId: property.id, label: 'A1', status: 'occupied' }).returning();
  const [tenant] = await db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Juan Perez', unitId: unit.id }).returning();
  const [contract] = await db.insert(schema.contracts)
    .values({ orgId: org.id, tenantId: tenant.id, unitId: unit.id, startDate: '2026-01-01', monthlyRent: '1200.00' })
    .returning();
  const [payment] = await db.insert(schema.payments)
    .values({ orgId: org.id, contractId: contract.id, tenantId: tenant.id, amount: '1200.00', paidAt, status: 'pending' })
    .returning();
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin' };
  return { org, admin, contract, payment };
}

describe('bank statement reconciliation (real SQL)', () => {
  it('imports credits once and skips duplicates on re-upload', async () => {
    const { org } = await seedAdmin();
    expect((await upload()).data).toEqual({ inserted: 2, duplicates: 0, skipped: 1, matched: 0, autoMatchSkipped: false });
    expect((await upload()).data).toEqual({ inserted: 0, duplicates: 2, skipped: 1, matched: 0, autoMatchSkipped: false });
    expect((await listBankLines(org.id, 'unmatched')).length).toBe(2);

    expect((await upload('a,b\n1,2')).error?.code).toBe('NO_HEADER');
    expect((await importBankStatement(null, form({}))).error?.code).toBe('VALIDATION_ERROR');
  });

  it('matches a line to an open payment, approves it and blocks a second match', async () => {
    const { org, payment } = await seedAdmin();
    await upload();
    expect((await openPaymentCandidates(org.id)).map((row) => row.tenantName)).toEqual(['Juan Perez']);

    const [first, second] = await listBankLines(org.id, 'unmatched');
    expect((await matchBankLine(null, form({ line_id: first.id, payment_id: payment.id }))).error).toBeUndefined();

    const [approved] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(approved.status).toBe('approved');
    expect((await listBankLines(org.id, 'matched')).map((row) => row.paymentId)).toEqual([payment.id]);

    expect((await matchBankLine(null, form({ line_id: second.id, payment_id: payment.id }))).error?.code).toBe('CONFLICT');
    expect((await matchBankLine(null, form({ line_id: first.id, payment_id: payment.id }))).error?.code).toBe('NOT_FOUND');
  });

  it('creates an approved payment from a line and toggles ignored lines', async () => {
    const { org, contract } = await seedAdmin();
    await upload();
    const [first, second] = await listBankLines(org.id, 'unmatched');

    const created = await createPaymentFromBankLine(null, form({ line_id: first.id, contract_id: contract.id }));
    const [row] = await db.select().from(schema.payments).where(eq(schema.payments.id, created.data!.paymentId));
    expect(row).toMatchObject({ amount: first.amount, paidAt: first.postedOn, status: 'approved', importSource: 'manual' });

    expect((await setBankLineIgnored(null, form({ line_id: second.id, ignored: 'true' }))).error).toBeUndefined();
    expect((await listBankLines(org.id, 'unmatched')).length).toBe(0);
    expect((await setBankLineIgnored(null, form({ line_id: second.id, ignored: 'false' }))).error).toBeUndefined();
    expect((await listBankLines(org.id, 'unmatched')).length).toBe(1);
  });

  it('rejects cross-org access and non-admins', async () => {
    const { contract, payment } = await seedAdmin();
    await seedAdmin();
    await upload();
    const [line] = await listBankLines(auth.ctx.orgId, 'unmatched');

    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error?.code).toBe('NOT_FOUND');
    expect((await createPaymentFromBankLine(null, form({ line_id: line.id, contract_id: contract.id }))).error?.code).toBe('NOT_FOUND');

    auth.ctx = { ...auth.ctx, role: 'tenant' };
    expect((await upload()).error?.code).toBe('UNAUTHORIZED');
    expect((await autoMatchBankStatement(null)).error?.code).toBe('UNAUTHORIZED');
  });

  it('imports an Excel statement and auto-matches by amount, date and reference', async () => {
    const { org, payment } = await seedAdmin('2026-03-04');
    const bytes = await buildXlsx([
      ['Fecha', 'Descripción', 'Referencia', 'Monto'],
      [46086, 'TRANSF JUAN PEREZ', 'OP-1', 1200],
      ['06/03/2026', 'DEPOSITO VARIOS', '', 350],
    ]);
    const result = await importBankStatement(null, form({ file: new File([bytes as BlobPart], 'marzo.xlsx') }));
    expect(result.data).toEqual({ inserted: 2, duplicates: 0, skipped: 0, matched: 1, autoMatchSkipped: false });

    const [matched] = await listBankLines(org.id, 'matched');
    expect(matched).toMatchObject({ postedOn: '2026-03-05', paymentId: payment.id });
    const [approved] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(approved).toMatchObject({ status: 'approved', approvedBy: auth.ctx.userId });
    expect((await listBankLines(org.id, 'unmatched')).map((line) => line.amount)).toEqual(['350.00']);

    const broken = await importBankStatement(null, form({ file: new File([(await buildZip({ 'a.txt': 'a' })) as BlobPart], 'x.xlsx') }));
    expect(broken.error?.code).toBe('UNREADABLE_FILE');
  });

  it('auto-matches pending lines on demand, leaving ambiguous ones for manual review', async () => {
    const { org, contract, payment } = await seedAdmin('2026-01-15');
    await upload();
    expect((await autoMatchBankStatement(null)).data).toEqual({ matched: 0 });

    await db.update(schema.payments).set({ paidAt: '2026-03-04' }).where(eq(schema.payments.id, payment.id));
    const [twin] = await db.insert(schema.payments)
      .values({ orgId: org.id, contractId: contract.id, tenantId: payment.tenantId, amount: '1200.00', paidAt: '2026-03-06', status: 'pending' })
      .returning();
    expect((await autoMatchBankStatement(null)).data).toEqual({ matched: 0 });

    await db.delete(schema.payments).where(eq(schema.payments.id, twin.id));
    expect((await autoMatchBankStatement(null)).data).toEqual({ matched: 1 });
    expect((await listBankLines(org.id, 'matched')).map((line) => line.paymentId)).toEqual([payment.id]);
  });

  it('never auto-matches against another org payments', async () => {
    const victim = await seedAdmin('2026-03-04');
    await seedAdmin('2026-01-15');
    await db.update(schema.payments).set({ paidAt: '2026-01-15' }).where(eq(schema.payments.orgId, auth.ctx.orgId));
    expect((await upload()).data?.matched).toBe(0);
    expect((await autoMatchBankStatement(null)).data).toEqual({ matched: 0 });

    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, victim.payment.id));
    expect(untouched.status).toBe('pending');
    expect(await listBankLines(victim.org.id, 'unmatched')).toEqual([]);
  });

  it('emits the approval audit trail and receipt notices for auto-approved payments', async () => {
    const { org, payment } = await seedAdmin('2026-03-04');
    expect((await upload()).data?.matched).toBe(1);

    const events = await db.select().from(schema.activityEvents)
      .where(and(eq(schema.activityEvents.orgId, org.id), eq(schema.activityEvents.action, 'payment_approved')));
    expect(events.map((event) => event.resourceId)).toEqual([payment.id]);
    expect(scheduleReceiptNotices).toHaveBeenCalledWith(org.id, [payment.id]);
  });

  it('does not auto-approve payments dated in a closed period', async () => {
    const { org, admin, payment } = await seedAdmin('2026-03-04');
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-03', closedBy: admin.id });
    expect((await upload()).data).toMatchObject({ matched: 0 });

    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('pending');
    expect((await listBankLines(org.id, 'unmatched')).length).toBe(2);
    expect(scheduleReceiptNotices).not.toHaveBeenCalled();
  });

  it('refuses a manual match or a payment from a line dated in a closed period', async () => {
    const { org, admin, contract, payment } = await seedAdmin('2026-03-04');
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-03', closedBy: admin.id });
    await upload();
    vi.mocked(scheduleReceiptNotices).mockClear();
    const [line] = await listBankLines(org.id, 'unmatched');

    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error?.code).toBe('PERIOD_CLOSED');
    expect((await createPaymentFromBankLine(null, form({ line_id: line.id, contract_id: contract.id }))).error?.code).toBe('PERIOD_CLOSED');
    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('pending');
    expect((await listBankLines(org.id, 'unmatched')).length).toBe(2);
    expect(scheduleReceiptNotices).not.toHaveBeenCalled();
  });

  it('emits the approval audit trail and receipt notices for a manual match', async () => {
    const { org, payment } = await seedAdmin('2026-01-15');
    await upload();
    const [line] = await listBankLines(org.id, 'unmatched');
    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error).toBeUndefined();

    const events = await db.select().from(schema.activityEvents)
      .where(and(eq(schema.activityEvents.orgId, org.id), eq(schema.activityEvents.action, 'payment_approved')));
    expect(events.map((event) => event.resourceId)).toEqual([payment.id]);
    expect(scheduleReceiptNotices).toHaveBeenCalledWith(org.id, [payment.id]);
  });

  it('never approves a rejected payment through a manual match', async () => {
    const { org, payment } = await seedAdmin('2026-01-15');
    await db.update(schema.payments).set({ status: 'rejected' }).where(eq(schema.payments.id, payment.id));
    await upload();
    const [line] = await listBankLines(org.id, 'unmatched');

    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error?.code).toBe('PAYMENT_REJECTED');
    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('rejected');
    expect((await listBankLines(org.id, 'matched')).length).toBe(0);
  });

  it('links an already approved payment in a closed period, since no ledger data changes', async () => {
    const { org, admin, payment } = await seedAdmin('2026-03-04');
    await db.update(schema.payments).set({ status: 'approved' }).where(eq(schema.payments.id, payment.id));
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-03', closedBy: admin.id });
    await upload();
    const [line] = await listBankLines(org.id, 'unmatched');

    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error).toBeUndefined();
    expect((await listBankLines(org.id, 'matched')).map((matched) => matched.paymentId)).toEqual([payment.id]);
    expect(scheduleReceiptNotices).not.toHaveBeenCalled();
  });

  it('leaves no partial state when the payment changes between the check and the write', async () => {
    const { org, payment } = await seedAdmin('2026-01-15');
    await upload();
    const [line] = await listBankLines(org.id, 'unmatched');
    auth.beforeUpdate = async () => {
      auth.beforeUpdate = null;
      await db.update(schema.payments).set({ status: 'rejected' }).where(eq(schema.payments.id, payment.id));
    };

    expect((await matchBankLine(null, form({ line_id: line.id, payment_id: payment.id }))).error?.code).toBe('CONFLICT');
    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('rejected');
    expect((await listBankLines(org.id, 'matched')).length).toBe(0);
  });

  it('emits the payment approved audit log when a payment is created from a line', async () => {
    const { org, admin, contract } = await seedAdmin('2026-01-15');
    await upload();
    const [line] = await listBankLines(org.id, 'unmatched');
    const approved = vi.spyOn(log, 'paymentApproved').mockImplementation(() => undefined);

    const result = await createPaymentFromBankLine(null, form({ line_id: line.id, contract_id: contract.id }));
    expect(approved).toHaveBeenCalledWith(admin.id, result.data?.paymentId, org.id);
    expect(scheduleReceiptNotices).toHaveBeenCalledTimes(1);
    approved.mockRestore();
  });

  it('needs tenant name or an exact reference, never a reference substring', async () => {
    const { org, payment } = await seedAdmin('2026-03-04');
    const statement = (description: string, reference: string) =>
      `Fecha,Descripcion,Referencia,Monto
05/03/2026,${description},${reference},1200.00`;

    await db.update(schema.payments).set({ reference: 'ABC12345' }).where(eq(schema.payments.id, payment.id));
    expect((await upload(statement('DEPOSITO VARIOS', ''))).data?.matched).toBe(0);
    expect((await upload(statement('PAGO ABC12345 VARIOS', ''))).data?.matched).toBe(0);
    expect((await upload(statement('DEPOSITO VARIOS', 'abc12345'))).data?.matched).toBe(1);
    expect((await listBankLines(org.id, 'matched')).map((line) => line.paymentId)).toEqual([payment.id]);
  });

  it.each([
    ['cash payments', { method: 'cash' }],
    ['foreign currency payments', { currency: 'USD' }],
    ['non-income movements', { movementType: 'sanction' }],
  ])('never auto-approves %s', async (_label, change) => {
    const { payment } = await seedAdmin('2026-03-04');
    await db.update(schema.payments).set(change).where(eq(schema.payments.id, payment.id));
    expect((await upload()).data?.matched).toBe(0);

    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('pending');
  });

  it('refuses to auto-match when the payment changed after it was selected', async () => {
    const { org, payment } = await seedAdmin('2026-03-04');
    for (const change of [{ amount: '999.00' }, { status: 'rejected' }]) {
      auth.beforeUpdate = async () => { await db.update(schema.payments).set(change).where(eq(schema.payments.id, payment.id)); };
      expect((await upload()).data?.matched).toBe(0);
      expect((await listBankLines(org.id, 'matched')).length).toBe(0);
      await db.update(schema.payments).set({ amount: '1200.00', status: 'pending' }).where(eq(schema.payments.id, payment.id));
    }
  });

  it('refuses to judge uniqueness on a truncated candidate set', async () => {
    const { org, contract, payment } = await seedAdmin('2026-03-04');
    const filler = Array.from({ length: 500 }, () => ({
      orgId: org.id, contractId: contract.id, tenantId: payment.tenantId, amount: '77.00', paidAt: '2026-03-04', status: 'pending',
    }));
    for (const part of chunk(filler, rowsPerInsert(schema.payments))) await db.insert(schema.payments).values(part);

    expect((await upload()).data).toMatchObject({ matched: 0, autoMatchSkipped: true });
    expect((await autoMatchBankStatement(null)).error?.code).toBe('AUTO_MATCH_TOO_LARGE');
    const [untouched] = await db.select().from(schema.payments).where(eq(schema.payments.id, payment.id));
    expect(untouched.status).toBe('pending');
  });

  it('rate limits import and auto-match per organization', async () => {
    await seedAdmin('2026-03-04');
    auth.bulkAllowed = false;
    expect((await upload()).error?.code).toBe('RATE_LIMITED');
    expect((await autoMatchBankStatement(null)).error?.code).toBe('RATE_LIMITED');
  });
});
