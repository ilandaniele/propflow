import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';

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

const accounting = async () => ({
  ...(await import('@/lib/accounting/sync')),
  ...(await import('@/lib/accounting/books')),
  ...(await import('@/lib/accounting/accounts')),
  ...(await import('@/lib/accounting/manual-entries')),
  ...(await import('@/lib/accounting/queries')),
});

async function seedLedgerOrg(db: SmokeDb) {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id, { email: `${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  const [unit] = await db.insert(schema.units).values({ orgId: org.id, propertyId: property.id, label: 'A1' }).returning();
  const [tenant] = await db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Ana Pérez', unitId: unit.id }).returning();
  const [contract] = await db.insert(schema.contracts)
    .values({ orgId: org.id, tenantId: tenant.id, unitId: unit.id, startDate: '2026-01-01', monthlyRent: '900.00' })
    .returning();
  const [category] = await db.insert(schema.expenseCategories).values({ orgId: org.id, name: 'Mantenimiento' }).returning();
  const owed = { orgId: org.id, contractId: contract.id, tenantId: tenant.id };
  const [payment] = await db.insert(schema.payments).values([
    { ...owed, amount: '900', paidAt: '2026-10-05', status: 'approved', method: 'cash' },
    { ...owed, amount: '100', paidAt: '2026-10-06', status: 'pending' },
    { ...owed, amount: '50', paidAt: '2026-11-01', status: 'approved' },
  ]).returning();
  await db.insert(schema.expenses).values([
    { orgId: org.id, amount: '80.25', description: 'Gasfitero', incurredOn: '2026-10-02', categoryId: category.id },
    { orgId: org.id, amount: '30', description: 'Otro mes', incurredOn: '2026-09-30' },
  ]);
  return { org, profile, payment };
}

const balanced = (lines: Array<{ debitCents: number; creditCents: number }>) =>
  lines.reduce((sum, l) => sum + l.debitCents - l.creditCents, 0) === 0;

describe('accounting books (real SQL)', () => {
  it('monthRange handles December rollover', async () => {
    const { monthRange } = await accounting();
    expect(monthRange('2026-12')).toEqual({ start: '2026-12-01', end: '2027-01-01' });
  });

  it('auto-seeds PCGE and posts one balanced entry per approved payment and expense, idempotently', async () => {
    const db = smoke.db;
    const { syncJournal, journalLinesFor, allAccounts } = await accounting();
    const { org, payment } = await seedLedgerOrg(db);

    expect(await syncJournal(org.id, '2026-10')).toEqual({ status: 'synced', inserted: 2, removed: 0, locked: 0 });
    expect((await allAccounts(org.id)).some((a) => a.code === '7542' && a.postingRole === 'income')).toBe(true);

    const lines = await journalLinesFor(org.id, '2026-10');
    expect(lines.map((l) => [l.accountCode, l.debitCents, l.creditCents])).toEqual([
      ['639', 8025, 0], ['1041', 0, 8025], ['1011', 90000, 0], ['7542', 0, 90000],
    ]);
    expect(lines[2]).toMatchObject({ sourceType: 'payment', sourceId: payment.id, description: 'Cobro alquiler - Ana Pérez' });
    expect(balanced(lines)).toBe(true);

    expect(await syncJournal(org.id, '2026-10')).toEqual({ status: 'synced', inserted: 0, removed: 0, locked: 0 });

    await db.update(schema.payments).set({ amount: '950' }).where(eq(schema.payments.id, payment.id));
    expect(await syncJournal(org.id, '2026-10')).toMatchObject({ inserted: 1, removed: 1 });
    await db.update(schema.payments).set({ status: 'rejected' }).where(eq(schema.payments.id, payment.id));
    expect(await syncJournal(org.id, '2026-10')).toMatchObject({ inserted: 0, removed: 1 });
    expect(await journalLinesFor(org.id, '2026-10')).toHaveLength(2);
  });

  it('closed period is never written and blocks manual entries', async () => {
    const db = smoke.db;
    const { syncJournal, createManualEntry, deleteManualEntry, roleAccounts } = await accounting();
    const { org, profile } = await seedLedgerOrg(db);
    await syncJournal(org.id, '2026-10');
    const accounts = (await roleAccounts(org.id))!;
    const entry = (date: string) => ({
      entryDate: date, description: 'Ajuste', currency: 'PEN',
      lines: [{ accountId: accounts.cash, debitCents: 500, creditCents: 0 }, { accountId: accounts.income, debitCents: 0, creditCents: 500 }],
    });
    const created = await createManualEntry(org.id, profile.id, entry('2026-10-20'));
    expect(created.status).toBe('created');

    await db.insert(schema.periodCloses).values([{ orgId: org.id, period: '2026-09' }, { orgId: org.id, period: '2026-10' }]);

    expect(await syncJournal(org.id, '2026-09')).toEqual({ status: 'closed' });
    const septEntries = await db.select().from(schema.journalEntries)
      .where(and(eq(schema.journalEntries.orgId, org.id), eq(schema.journalEntries.period, '2026-09')));
    expect(septEntries).toHaveLength(0);

    expect(await createManualEntry(org.id, profile.id, entry('2026-09-15'))).toEqual({ status: 'period_closed', period: '2026-09' });
    expect(await deleteManualEntry(org.id, (created as { id: string }).id)).toEqual({ status: 'period_closed', period: '2026-10' });
  });

  it('isolates orgs and protects accounts in use', async () => {
    const db = smoke.db;
    const { syncJournal, journalLinesFor, createManualEntry, deleteManualEntry, deleteAccount, updateAccount, roleAccounts, journalPage } = await accounting();
    const a = await seedLedgerOrg(db);
    const b = await seedLedgerOrg(db);
    await syncJournal(a.org.id, '2026-10');
    const accountsA = (await roleAccounts(a.org.id))!;
    const [entryA] = await db.select({ id: schema.journalEntries.id }).from(schema.journalEntries).where(eq(schema.journalEntries.orgId, a.org.id));

    expect(await journalLinesFor(b.org.id, '2026-10')).toEqual([]);
    expect((await journalPage(b.org.id, '2026-10', 1, 50)).items).toEqual([]);
    const foreign = {
      entryDate: '2026-10-20', description: 'x', currency: 'PEN',
      lines: [{ accountId: accountsA.cash, debitCents: 1, creditCents: 0 }, { accountId: accountsA.income, debitCents: 0, creditCents: 1 }],
    };
    expect(await createManualEntry(b.org.id, b.profile.id, foreign)).toEqual({ status: 'invalid_account' });
    expect(await deleteManualEntry(b.org.id, entryA.id)).toEqual({ status: 'not_found' });
    expect(await deleteManualEntry(a.org.id, entryA.id)).toEqual({ status: 'not_manual' });
    expect(await deleteAccount(b.org.id, accountsA.cash)).toBe('not_found');
    expect(await updateAccount(b.org.id, accountsA.cash, { name: 'hijack' })).toBeNull();
    expect(await deleteAccount(a.org.id, accountsA.cash)).toBe('in_use');

    await updateAccount(a.org.id, accountsA.cash, { active: false });
    expect(await createManualEntry(a.org.id, a.profile.id, foreign)).toEqual({ status: 'invalid_account' });
  });

  it('ledger running balance and trial balance carry opening balances', async () => {
    const db = smoke.db;
    const { syncJournal, ledgerLines, trialBalance, journalPage, ledgerPage } = await accounting();
    const { org } = await seedLedgerOrg(db);
    await syncJournal(org.id, '2026-09');
    await syncJournal(org.id, '2026-10');

    const bank = (await ledgerLines(org.id, '2026-10')).filter((r) => r.accountCode === '1041');
    expect(bank.map((r) => [r.creditCents, r.balanceCents])).toEqual([[8025, -11025]]);

    const rows = await trialBalance(org.id, '2026-10');
    expect(rows.find((r) => r.accountCode === '1041')).toMatchObject({ openingCents: -3000, debitCents: 0, creditCents: 8025 });
    expect(rows.find((r) => r.accountCode === '7542')).toMatchObject({ openingCents: 0, creditCents: 90000 });
    expect(rows.reduce((sum, r) => sum + r.openingCents + r.debitCents - r.creditCents, 0)).toBe(0);

    const first = await journalPage(org.id, '2026-10', 1, 1);
    expect(first.hasMore).toBe(true);
    expect(first.items.map((l) => l.entryNo)).toEqual([1, 1]);
    const second = await journalPage(org.id, '2026-10', 2, 1);
    expect(second).toMatchObject({ hasMore: false });
    expect(second.items.map((l) => [l.entryNo, l.accountCode])).toEqual([[2, '1011'], [2, '7542']]);
    expect((await ledgerPage(org.id, '2026-10', undefined, 1, 3)).items).toHaveLength(3);
  });
});
