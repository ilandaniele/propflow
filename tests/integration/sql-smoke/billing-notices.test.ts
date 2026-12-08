import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedContract, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const senders = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_input: { to: string; subject: string; html: string }) => ({ success: true as boolean, error: undefined as string | undefined })),
  sendTemplate: vi.fn(async (_orgId: string, _input: { to: string; templateName: string; bodyParams: string[] }) => ({ success: true as boolean, error: undefined as string | undefined })),
}));
vi.mock('@/lib/notifications/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/email')>()),
  sendEmail: senders.sendEmail,
}));
vi.mock('@/lib/whatsapp', () => ({ getWhatsAppProvider: () => ({ sendTemplate: senders.sendTemplate }) }));

import { runChargeNotices } from '@/lib/notifications/charge-notices';
import { getBillingNoticeSettings, getDueReminderDays, saveBillingNoticeSettings } from '@/lib/notifications/billing-notice-settings';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T15:00:00Z');
const OLD = new Date('2026-11-01T15:00:00Z');
const ENABLED_AT = new Date('2026-10-01T00:00:00Z');

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  senders.sendEmail.mockClear();
  senders.sendTemplate.mockClear();
});

type TenantPatch = Partial<typeof schema.tenants.$inferInsert>;

/** Seeds an org with notices on since `enabledAt`; `null` leaves it without a settings row. */
async function seedResident(tenantPatch: TenantPatch = {}, enabledAt: Date | null = ENABLED_AT) {
  const org = await seedOrg(db);
  if (enabledAt) await db.insert(schema.billingNoticeSettings).values({ orgId: org.id, enabled: true, enabledAt });
  const profile = await seedProfile(db, org.id, { role: 'tenant', email: null });
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id);
  const { tenant, contract } = await seedContract(db, org.id, unit.id);
  await db.update(schema.tenants).set({ profileId: profile.id, ...tenantPatch }).where(eq(schema.tenants.id, tenant.id));
  return { orgId: org.id, profileId: profile.id, tenantId: tenant.id, contractId: contract.id };
}

async function seedCharge(r: { orgId: string; tenantId: string; contractId: string }, dueDate: string | null, createdAt: Date) {
  const [row] = await db.insert(schema.charges).values({
    id: crypto.randomUUID(), orgId: r.orgId, contractId: r.contractId, tenantId: r.tenantId,
    description: 'Alquiler diciembre', amount: '850.00', dueDate, createdAt, updatedAt: createdAt,
  }).returning();
  return row;
}

async function seedPayment(r: { orgId: string; tenantId: string; contractId: string }, amount: string, status = 'approved') {
  await db.insert(schema.payments).values({
    id: crypto.randomUUID(), orgId: r.orgId, contractId: r.contractId, tenantId: r.tenantId,
    amount, paidAt: '2026-12-05', status,
  });
}

function ledgerFor(chargeId: string) {
  return db.select().from(schema.billingNotices).where(eq(schema.billingNotices.targetId, chargeId));
}

function inboxFor(profileId: string) {
  return db.select().from(schema.notificationInbox).where(eq(schema.notificationInbox.profileId, profileId));
}

describe('charge notices (real SQL)', () => {
  it('notifies a new charge over WhatsApp once, with an inbox entry', async () => {
    const r = await seedResident({ whatsappPhone: '+51999000111', whatsappOptIn: true, email: 'wa@example.com' });
    const charge = await seedCharge(r, '2026-12-30', NOW);

    await runChargeNotices(TODAY, NOW);
    await runChargeNotices(TODAY, NOW);

    expect(senders.sendTemplate).toHaveBeenCalledTimes(1);
    expect(senders.sendTemplate.mock.calls[0]).toEqual([r.orgId, expect.objectContaining({ to: '+51999000111', templateName: 'cargo_emitido' })]);
    expect(senders.sendTemplate.mock.calls[0][1].bodyParams).toHaveLength(4);
    expect(senders.sendEmail).not.toHaveBeenCalled();
    expect(await ledgerFor(charge.id)).toEqual([
      expect.objectContaining({ orgId: r.orgId, kind: 'charge_issued', channel: 'whatsapp', status: 'sent' }),
    ]);
    expect(await inboxFor(r.profileId)).toEqual([
      expect.objectContaining({ type: 'charge_issued', relatedType: 'charge', relatedId: charge.id }),
    ]);
  });

  it('falls back to email and skips the due notice when issued inside the window', async () => {
    const r = await seedResident({ email: 'mail@example.com' });
    const charge = await seedCharge(r, '2026-12-10', NOW);

    await runChargeNotices(TODAY, NOW);

    expect(senders.sendEmail).toHaveBeenCalledTimes(1);
    expect(senders.sendEmail.mock.calls[0][0]).toMatchObject({ to: 'mail@example.com' });
    const ledger = await ledgerFor(charge.id);
    expect(ledger).toHaveLength(2);
    expect(ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'charge_issued', channel: 'email', status: 'sent' }),
      expect.objectContaining({ kind: 'payment_due', status: 'skipped' }),
    ]));
  });

  it('respects the payment email opt-out but still writes the inbox', async () => {
    const r = await seedResident({ email: 'optout@example.com' });
    await db.insert(schema.notificationPreferences).values({ profileId: r.profileId, orgId: r.orgId, paymentDueEmail: false });
    const charge = await seedCharge(r, null, NOW);

    await runChargeNotices(TODAY, NOW);

    expect(senders.sendEmail).not.toHaveBeenCalled();
    expect(await ledgerFor(charge.id)).toEqual([expect.objectContaining({ kind: 'charge_issued', status: 'skipped', channel: null })]);
    expect(await inboxFor(r.profileId)).toHaveLength(1);
  });

  it('sends due reminders inside the org window only', async () => {
    const r = await seedResident({ email: 'due@example.com' });
    const soon = await seedCharge(r, '2026-12-10', OLD);
    const far = await seedCharge(r, '2026-12-20', OLD);
    const past = await seedCharge(r, '2026-12-01', OLD);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(soon.id)).toEqual([expect.objectContaining({ kind: 'payment_due', channel: 'email', status: 'sent' })]);
    expect(await ledgerFor(far.id)).toEqual([]);
    expect(await ledgerFor(past.id)).toEqual([]);

    await saveBillingNoticeSettings(r.orgId, { enabled: true, dueReminderDays: 15 });
    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(far.id)).toEqual([expect.objectContaining({ kind: 'payment_due', status: 'sent' })]);
    expect(await ledgerFor(soon.id)).toHaveLength(1);
    const dueInbox = await db.select().from(schema.notificationInbox)
      .where(and(eq(schema.notificationInbox.profileId, r.profileId), inArray(schema.notificationInbox.relatedId, [soon.id, far.id])));
    expect(dueInbox.map((row) => row.type)).toEqual(['payment_due', 'payment_due']);
  });

  it('stays silent for orgs without settings or with notices switched off', async () => {
    const none = await seedResident({ email: 'none@example.com' }, null);
    const off = await seedResident({ email: 'off@example.com' });
    await db.update(schema.billingNoticeSettings).set({ enabled: false }).where(eq(schema.billingNoticeSettings.orgId, off.orgId));
    const noneIssued = await seedCharge(none, '2026-12-10', NOW);
    const noneDue = await seedCharge(none, '2026-12-10', OLD);
    const offIssued = await seedCharge(off, '2026-12-10', NOW);
    const offDue = await seedCharge(off, '2026-12-10', OLD);

    await runChargeNotices(TODAY, NOW);

    for (const charge of [noneIssued, noneDue, offIssued, offDue]) expect(await ledgerFor(charge.id)).toEqual([]);
    expect(senders.sendEmail).not.toHaveBeenCalled();
    expect(senders.sendTemplate).not.toHaveBeenCalled();
    expect(await inboxFor(none.profileId)).toEqual([]);
    expect(await inboxFor(off.profileId)).toEqual([]);
  });

  it('never backfills issued notices for charges created before notices were enabled', async () => {
    const enabledAt = new Date('2026-12-08T12:00:00Z');
    const r = await seedResident({ email: 'backfill@example.com' }, enabledAt);
    const before = await seedCharge(r, null, new Date('2026-12-08T11:59:59Z'));
    const after = await seedCharge(r, null, new Date('2026-12-08T12:00:00Z'));

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(before.id)).toEqual([]);
    expect(await ledgerFor(after.id)).toEqual([expect.objectContaining({ kind: 'charge_issued', status: 'sent' })]);
    expect(senders.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('skips due reminders for charges already covered by approved payments', async () => {
    const r = await seedResident({ email: 'covered@example.com' });
    const oldest = await seedCharge(r, '2026-12-09', OLD);
    const middle = await seedCharge(r, '2026-12-10', OLD);
    const latest = await seedCharge(r, '2026-12-11', OLD);
    await seedPayment(r, '850.00');
    await seedPayment(r, '850.00', 'pending');
    await seedPayment(r, '100.00', 'rejected');

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(oldest.id)).toEqual([]);
    expect(await ledgerFor(middle.id)).toEqual([expect.objectContaining({ kind: 'payment_due', status: 'sent' })]);
    expect(await ledgerFor(latest.id)).toEqual([expect.objectContaining({ kind: 'payment_due', status: 'sent' })]);

    await seedPayment(r, '2550.00');
    senders.sendEmail.mockClear();
    const extra = await seedCharge(r, '2026-12-12', OLD);
    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(extra.id)).toEqual([]);
    expect(senders.sendEmail).not.toHaveBeenCalled();
  });

  it('settles a part-paid charge only once payments reach the full running total', async () => {
    const r = await seedResident({ email: 'partial@example.com' });
    const charge = await seedCharge(r, '2026-12-10', OLD);
    await seedPayment(r, '849.99');

    await runChargeNotices(TODAY, NOW);
    expect(await ledgerFor(charge.id)).toEqual([expect.objectContaining({ kind: 'payment_due' })]);
  });

  it('keeps payments of one tenant from settling another tenant charges', async () => {
    const payer = await seedResident({ email: 'payer@example.com' });
    const debtor = await seedResident({ email: 'debtor@example.com' });
    await seedPayment(payer, '5000.00');
    const charge = await seedCharge(debtor, '2026-12-10', OLD);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(charge.id)).toEqual([expect.objectContaining({ kind: 'payment_due', status: 'sent' })]);
  });

  it('ignores charges whose tenant belongs to another org', async () => {
    const owner = await seedResident({ email: 'cross@example.com' });
    const other = await seedOrg(db);
    await db.insert(schema.billingNoticeSettings).values({ orgId: other.id, enabled: true, enabledAt: ENABLED_AT });
    const otherProperty = await seedProperty(db, other.id);
    const otherUnit = await seedUnit(db, other.id, otherProperty.id);
    const { contract } = await seedContract(db, other.id, otherUnit.id);
    const charge = await seedCharge({ orgId: other.id, tenantId: owner.tenantId, contractId: contract.id }, '2026-12-09', NOW);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(charge.id)).toEqual([]);
    expect(senders.sendEmail.mock.calls.map(([input]) => input.to)).not.toContain('cross@example.com');
  });
});

describe('billing notice settings (real SQL)', () => {
  it('defaults to off with 3 days, upserts and rejects out-of-range values', async () => {
    const org = await seedOrg(db);
    expect(await getBillingNoticeSettings(org.id)).toEqual({ enabled: false, dueReminderDays: 3 });
    await saveBillingNoticeSettings(org.id, { enabled: false, dueReminderDays: 7 });
    await saveBillingNoticeSettings(org.id, { enabled: false, dueReminderDays: 5 });
    expect(await getDueReminderDays(org.id)).toBe(5);
    await expect(saveBillingNoticeSettings(org.id, { enabled: false, dueReminderDays: 16 })).rejects.toThrow();
  });

  it('stamps enabledAt on the off to on transition only and clears it when turned off', async () => {
    const org = await seedOrg(db);
    const first = new Date('2026-12-01T10:00:00Z');
    const later = new Date('2026-12-05T10:00:00Z');
    const enabledAtOf = async () => (await db.select().from(schema.billingNoticeSettings)
      .where(eq(schema.billingNoticeSettings.orgId, org.id)))[0].enabledAt;

    await saveBillingNoticeSettings(org.id, { enabled: true, dueReminderDays: 3 }, first);
    expect(await enabledAtOf()).toEqual(first);
    await saveBillingNoticeSettings(org.id, { enabled: true, dueReminderDays: 4 }, later);
    expect(await enabledAtOf()).toEqual(first);
    await saveBillingNoticeSettings(org.id, { enabled: false, dueReminderDays: 4 }, later);
    expect(await enabledAtOf()).toBeNull();
    await saveBillingNoticeSettings(org.id, { enabled: true, dueReminderDays: 4 }, later);
    expect(await enabledAtOf()).toEqual(later);
    expect(await getBillingNoticeSettings(org.id)).toEqual({ enabled: true, dueReminderDays: 4 });
  });
});
