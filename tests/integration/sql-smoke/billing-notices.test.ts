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

beforeEach(async () => {
  // runChargeNotices spans every org, so orgs seeded by earlier tests must not leave candidates behind.
  await db.update(schema.billingNoticeSettings).set({ enabled: false });
  senders.sendEmail.mockReset().mockResolvedValue({ success: true, error: undefined });
  senders.sendTemplate.mockReset().mockResolvedValue({ success: true, error: undefined });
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

/** Adds another resident (own tenant, unit and contract) to an existing org. */
async function addResident(orgId: string, tenantPatch: TenantPatch = {}) {
  const property = await seedProperty(db, orgId);
  const unit = await seedUnit(db, orgId, property.id);
  const { tenant, contract } = await seedContract(db, orgId, unit.id);
  await db.update(schema.tenants).set(tenantPatch).where(eq(schema.tenants.id, tenant.id));
  return { orgId, tenantId: tenant.id, contractId: contract.id };
}

async function ledgerRow(chargeId: string, kind: string) {
  return (await ledgerFor(chargeId)).find((row) => row.kind === kind);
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

describe('charge notice retries (real SQL)', () => {
  it('retries a failed send once, without a second inbox entry, and stops after three attempts', async () => {
    const r = await seedResident({ email: 'retry@example.com' });
    const charge = await seedCharge(r, null, NOW);
    senders.sendEmail.mockResolvedValueOnce({ success: false, error: 'provider_down' });

    await runChargeNotices(TODAY, NOW);
    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'failed', channel: 'email', error: 'provider_down', attempts: 1 });

    await runChargeNotices(TODAY, NOW);
    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'sent', channel: 'email', error: null, attempts: 2 });
    expect(senders.sendEmail).toHaveBeenCalledTimes(2);
    expect(await inboxFor(r.profileId)).toHaveLength(1);

    await runChargeNotices(TODAY, NOW);
    expect(senders.sendEmail).toHaveBeenCalledTimes(2);
  });

  it('gives up on a send that keeps failing after three attempts', async () => {
    const r = await seedResident({ email: 'always-down@example.com' });
    const charge = await seedCharge(r, null, NOW);
    senders.sendEmail.mockResolvedValue({ success: false, error: 'provider_down' });

    for (let run = 0; run < 5; run++) await runChargeNotices(TODAY, NOW);

    expect(senders.sendEmail).toHaveBeenCalledTimes(3);
    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'failed', attempts: 3 });
  });

  it('retries a pending claim abandoned for over 30 minutes but not a fresh one', async () => {
    const r = await seedResident({ email: 'stale@example.com' });
    const stale = await seedCharge(r, null, NOW);
    const fresh = await seedCharge(r, null, NOW);
    const claimedAt = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);
    await db.insert(schema.billingNotices).values([
      { orgId: r.orgId, kind: 'charge_issued', targetId: stale.id, tenantId: r.tenantId, status: 'pending', attempts: 1, updatedAt: claimedAt(31) },
      { orgId: r.orgId, kind: 'charge_issued', targetId: fresh.id, tenantId: r.tenantId, status: 'pending', attempts: 1, updatedAt: claimedAt(5) },
    ]);

    await runChargeNotices(TODAY, NOW);

    expect(senders.sendEmail).toHaveBeenCalledTimes(1);
    expect(await ledgerRow(stale.id, 'charge_issued')).toMatchObject({ status: 'sent', attempts: 2 });
    expect(await ledgerRow(fresh.id, 'charge_issued')).toMatchObject({ status: 'pending', attempts: 1 });
  });

  it('falls back to email when WhatsApp fails and the tenant can receive email', async () => {
    const r = await seedResident({ whatsappPhone: '+51999000222', whatsappOptIn: true, email: 'fallback@example.com' });
    const charge = await seedCharge(r, null, NOW);
    senders.sendTemplate.mockResolvedValueOnce({ success: false, error: 'template_rejected' });

    await runChargeNotices(TODAY, NOW);

    expect(senders.sendTemplate).toHaveBeenCalledTimes(1);
    expect(senders.sendEmail).toHaveBeenCalledTimes(1);
    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'sent', channel: 'email', error: null });
  });

  it('records a WhatsApp failure when there is no email to fall back to or the tenant opted out', async () => {
    const noEmail = await seedResident({ whatsappPhone: '+51999000333', whatsappOptIn: true, email: null });
    const optedOut = await seedResident({ whatsappPhone: '+51999000444', whatsappOptIn: true, email: 'out@example.com' });
    await db.insert(schema.notificationPreferences).values({ profileId: optedOut.profileId, orgId: optedOut.orgId, paymentDueEmail: false });
    const a = await seedCharge(noEmail, null, NOW);
    const b = await seedCharge(optedOut, null, NOW);
    senders.sendTemplate.mockResolvedValue({ success: false, error: 'wa_down' });

    await runChargeNotices(TODAY, NOW);

    expect(senders.sendEmail).not.toHaveBeenCalled();
    expect(await ledgerRow(a.id, 'charge_issued')).toMatchObject({ status: 'failed', channel: 'whatsapp', error: 'wa_down' });
    expect(await ledgerRow(b.id, 'charge_issued')).toMatchObject({ status: 'failed', channel: 'whatsapp', error: 'wa_down' });
  });

  it('only pre-skips the due notice once the issued notice really went out', async () => {
    const r = await seedResident({ email: 'window@example.com' });
    const charge = await seedCharge(r, '2026-12-10', NOW);
    senders.sendEmail.mockResolvedValueOnce({ success: false, error: 'provider_down' });

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'failed' });
    expect(await ledgerRow(charge.id, 'payment_due')).not.toMatchObject({ status: 'skipped' });
  });

  it('does not pre-skip the due notice for an issued notice that had no channel', async () => {
    const r = await seedResident({ email: null });
    const charge = await seedCharge(r, '2026-12-10', NOW);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerRow(charge.id, 'charge_issued')).toMatchObject({ status: 'skipped', channel: null });
    expect(await ledgerRow(charge.id, 'payment_due')).toMatchObject({ status: 'skipped', channel: null });
    expect(senders.sendEmail).not.toHaveBeenCalled();
  });
});

describe('charge notice budgets and fairness (real SQL)', () => {
  it('gives each kind its own send budget', async () => {
    const r = await seedResident({ email: 'budget-0@example.com' });
    const residents = [r];
    for (let i = 1; i < 12; i++) residents.push({ ...(await addResident(r.orgId, { email: `budget-${i}@example.com` })), profileId: r.profileId });
    for (const resident of residents) await seedCharge(resident, null, NOW);
    for (const resident of residents) await seedCharge(resident, '2026-12-10', OLD);

    expect(await runChargeNotices(TODAY, NOW)).toBe(20);

    const sent = (kind: string) => db.select().from(schema.billingNotices)
      .where(and(eq(schema.billingNotices.orgId, r.orgId), eq(schema.billingNotices.kind, kind), eq(schema.billingNotices.status, 'sent')));
    expect(await sent('charge_issued')).toHaveLength(10);
    expect(await sent('payment_due')).toHaveLength(10);
  });

  it('serves every org before an org with a large backlog takes the rest of the budget', async () => {
    const big = await seedResident({ email: 'big-0@example.com' });
    const bigResidents = [big];
    for (let i = 1; i < 15; i++) bigResidents.push({ ...(await addResident(big.orgId, { email: `big-${i}@example.com` })), profileId: big.profileId });
    const small = await seedResident({ email: 'small-0@example.com' });
    const smallResidents = [small];
    for (let i = 1; i < 3; i++) smallResidents.push({ ...(await addResident(small.orgId, { email: `small-${i}@example.com` })), profileId: small.profileId });
    // The big org's charges were created first, so a plain oldest-first queue would starve the small org.
    for (const resident of bigResidents) await seedCharge(resident, '2026-12-09', OLD);
    for (const resident of smallResidents) await seedCharge(resident, '2026-12-10', OLD);

    await runChargeNotices(TODAY, NOW);

    const sentTo = senders.sendEmail.mock.calls.map(([input]) => input.to);
    expect(sentTo).toHaveLength(10);
    expect(sentTo.filter((to) => to.startsWith('small-'))).toHaveLength(3);
    expect(sentTo.filter((to) => to.startsWith('big-'))).toHaveLength(7);
  });

  it('sends the soonest due dates first within an org', async () => {
    const r = await seedResident({ email: 'order-0@example.com' });
    await saveBillingNoticeSettings(r.orgId, { enabled: true, dueReminderDays: 15 });
    const residents = [r];
    for (let i = 1; i < 12; i++) residents.push({ ...(await addResident(r.orgId, { email: `order-${i}@example.com` })), profileId: r.profileId });
    const charges = [];
    // Created latest-due first, so creation order is the reverse of due order.
    for (let i = 0; i < 12; i++) charges.push(await seedCharge(residents[i], `2026-12-${String(20 - i).padStart(2, '0')}`, new Date(OLD.getTime() + i * 1000)));

    await runChargeNotices(TODAY, NOW);

    const notified = new Set((await db.select({ id: schema.billingNotices.targetId }).from(schema.billingNotices)
      .where(and(eq(schema.billingNotices.orgId, r.orgId), eq(schema.billingNotices.status, 'sent')))).map((row) => row.id));
    expect(charges.slice(2).every((c) => notified.has(c.id))).toBe(true);
    expect(charges.slice(0, 2).some((c) => notified.has(c.id))).toBe(false);
  });

  it('does not charge inbox-only residents against the send budget', async () => {
    const r = await seedResident({ email: null });
    const residents = [r];
    for (let i = 1; i < 10; i++) residents.push({ ...(await addResident(r.orgId, { email: null })), profileId: r.profileId });
    for (let i = 0; i < 5; i++) residents.push({ ...(await addResident(r.orgId, { email: `reach-${i}@example.com` })), profileId: r.profileId });
    for (const resident of residents) await seedCharge(resident, null, NOW);

    expect(await runChargeNotices(TODAY, NOW)).toBe(5);
    expect(senders.sendEmail).toHaveBeenCalledTimes(5);
  });
});

describe('charge notice eligibility (real SQL)', () => {
  it('ignores charges of inactive tenants and of contracts that are not active', async () => {
    const inactive = await seedResident({ email: 'inactive@example.com', tenantStatus: 'inactive' });
    const ended = await seedResident({ email: 'ended@example.com' });
    await db.update(schema.contracts).set({ status: 'terminated' }).where(eq(schema.contracts.id, ended.contractId));
    const pending = await seedResident({ email: 'pending@example.com', tenantStatus: 'pending' });
    const unset = await seedResident({ email: 'unset@example.com' });
    const charges = {
      inactive: [await seedCharge(inactive, null, NOW), await seedCharge(inactive, '2026-12-10', OLD)],
      ended: [await seedCharge(ended, null, NOW), await seedCharge(ended, '2026-12-10', OLD)],
      pending: await seedCharge(pending, null, NOW),
      unset: await seedCharge(unset, null, NOW),
    };

    await runChargeNotices(TODAY, NOW);

    for (const charge of [...charges.inactive, ...charges.ended]) expect(await ledgerFor(charge.id)).toEqual([]);
    expect(await ledgerFor(charges.pending.id)).toEqual([expect.objectContaining({ status: 'sent' })]);
    expect(await ledgerFor(charges.unset.id)).toEqual([expect.objectContaining({ status: 'sent' })]);
    expect(senders.sendEmail.mock.calls.map(([input]) => input.to).sort()).toEqual(['pending@example.com', 'unset@example.com']);
  });

  it('skips the issued notice for a charge already covered by approved payments', async () => {
    const r = await seedResident({ email: 'settled@example.com' });
    const settled = await seedCharge(r, '2026-12-30', NOW);
    await seedPayment(r, '850.00');
    const open = await seedCharge(r, '2026-12-31', NOW);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(settled.id)).toEqual([]);
    expect(await ledgerFor(open.id)).toEqual([expect.objectContaining({ kind: 'charge_issued', status: 'sent' })]);
  });

  it('leaves charges already reminded by the legacy reminder engine alone', async () => {
    const r = await seedResident({ email: 'legacy@example.com' });
    const reminded = await seedCharge(r, '2026-12-10', OLD);
    const failedBefore = await seedCharge(r, '2026-12-10', OLD);
    const otherDay = await seedCharge(r, '2026-12-11', OLD);
    const legacy = (targetId: string, status: string, scheduledFor: string) => ({
      orgId: r.orgId, type: 'payment_due', targetType: 'charge', targetId, scheduledFor, status,
    });
    await db.insert(schema.reminders).values([
      legacy(reminded.id, 'sent', '2026-12-08'),
      legacy(failedBefore.id, 'failed', '2026-12-08'),
      legacy(otherDay.id, 'sent', '2026-12-07'),
    ]);

    await runChargeNotices(TODAY, NOW);

    expect(await ledgerFor(reminded.id)).toEqual([]);
    expect(await ledgerFor(otherDay.id)).toEqual([]);
    expect(await ledgerFor(failedBefore.id)).toEqual([expect.objectContaining({ kind: 'payment_due', status: 'sent' })]);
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
