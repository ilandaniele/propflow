import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

import { recordActivity } from '@/lib/activity/record';
import { listActivity, listAuditActors, listAuditLog } from '@/lib/activity/queries';
import { AUDIT_PAGE_SIZE, resolveAuditFilters } from '@/lib/activity/filters';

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

const email = () => `u-${crypto.randomUUID()}@example.com`;

async function seedOrgWithAdmins() {
  const org = await seedOrg(db);
  const ana = await seedProfile(db, org.id, { fullName: 'Ana', email: email() });
  const beto = await seedProfile(db, org.id, { fullName: 'Beto', email: email() });
  return { org, ana, beto };
}

async function eventsOf(orgId: string) {
  return db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, orgId));
}

describe('audit log (real SQL)', () => {
  it('filters by actor, module and date, scoped to the org', async () => {
    const { org, ana, beto } = await seedOrgWithAdmins();
    const other = await seedOrg(db);
    await recordActivity([
      { orgId: org.id, actorId: ana.id, action: 'payment_approved', resourceType: 'payment', resourceId: 'p1' },
      { orgId: org.id, actorId: beto.id, action: 'charge_created', resourceType: 'charge', summary: 'Agua · 30' },
      { orgId: org.id, actorId: ana.id, action: 'late_fee_settings_updated', resourceType: 'late_fee_settings' },
      { orgId: other.id, actorId: null, action: 'payment_approved', resourceType: 'payment' },
    ]);
    await db.insert(schema.activityEvents).values({
      orgId: org.id, actorId: ana.id, action: 'statement_sent', module: 'statements', resourceType: 'account_statement',
      createdAt: new Date('2026-01-10T12:00:00Z'),
    });

    const all = await listAuditLog(org.id, resolveAuditFilters({}));
    expect(all.events).toHaveLength(4);
    expect(all.hasNext).toBe(false);
    expect(all.events.at(-1)?.action).toBe('statement_sent');

    const byAna = await listAuditLog(org.id, resolveAuditFilters({ actor: ana.id }));
    expect(byAna.events.map((e) => e.actorName)).toEqual(['Ana', 'Ana', 'Ana']);

    const charges = await listAuditLog(org.id, resolveAuditFilters({ module: 'charges' }));
    expect(charges.events).toEqual([expect.objectContaining({ action: 'charge_created', actorName: 'Beto', summary: 'Agua · 30' })]);

    const january = await listAuditLog(org.id, resolveAuditFilters({ from: '2026-01-01', to: '2026-01-31' }));
    expect(january.events.map((e) => e.action)).toEqual(['statement_sent']);

    const otherOrgActor = await listAuditLog(other.id, resolveAuditFilters({ actor: ana.id }));
    expect(otherOrgActor.events).toEqual([]);

    expect((await listAuditActors(org.id)).map((a) => a.name)).toEqual(['Ana', 'Beto']);
    expect(await listAuditActors(other.id)).toEqual([]);
  });

  it('paginates with a fixed page size', async () => {
    const { org, ana } = await seedOrgWithAdmins();
    await recordActivity(Array.from({ length: AUDIT_PAGE_SIZE + 3 }, (_, i) => ({
      orgId: org.id, actorId: ana.id, action: 'payment_created' as const, resourceType: 'payment', resourceId: `p${i}`,
    })));

    const first = await listAuditLog(org.id, resolveAuditFilters({}));
    const second = await listAuditLog(org.id, resolveAuditFilters({ page: '2' }));
    expect(first.events).toHaveLength(AUDIT_PAGE_SIZE);
    expect(first.hasNext).toBe(true);
    expect(second.events).toHaveLength(3);
    expect(second.hasNext).toBe(false);
    const ids = new Set([...first.events, ...second.events].map((e) => e.id));
    expect(ids.size).toBe(AUDIT_PAGE_SIZE + 3);
  });

  it('keeps audit events, including free-text expenses, out of the tenant activity feed', async () => {
    const { org, ana } = await seedOrgWithAdmins();
    await recordActivity([
      { orgId: org.id, actorId: ana.id, action: 'payment_approved', resourceType: 'payment' },
      { orgId: org.id, actorId: ana.id, action: 'expense_recorded', resourceType: 'expense', summary: 'Reparacion unidad 4B' },
      { orgId: org.id, actorId: ana.id, action: 'incident_resolved', resourceType: 'incident' },
    ]);
    expect((await listActivity(org.id)).map((e) => e.action)).toEqual(['incident_resolved']);
  });

  it('is append-only: updates and deletes are rejected', async () => {
    const { org, ana, beto } = await seedOrgWithAdmins();
    await recordActivity({ orgId: org.id, actorId: ana.id, action: 'payment_approved', resourceType: 'payment', summary: 'original' });
    const [event] = await eventsOf(org.id);

    await expect(db.update(schema.activityEvents).set({ summary: 'tampered' }).where(eq(schema.activityEvents.id, event.id)))
      .rejects.toThrow();
    await expect(db.update(schema.activityEvents).set({ actorId: beto.id }).where(eq(schema.activityEvents.id, event.id)))
      .rejects.toThrow();
    await expect(db.update(schema.activityEvents).set({ createdAt: new Date(0) }).where(eq(schema.activityEvents.id, event.id)))
      .rejects.toThrow();
    await expect(db.delete(schema.activityEvents).where(eq(schema.activityEvents.id, event.id))).rejects.toThrow();

    expect(await eventsOf(org.id)).toEqual([expect.objectContaining({ summary: 'original', actorId: ana.id })]);
  });

  it('still lets a deleted profile null its actor and a deleted org cascade', async () => {
    const { org, ana } = await seedOrgWithAdmins();
    await recordActivity({ orgId: org.id, actorId: ana.id, action: 'api_key_revoked', resourceType: 'api_key' });

    await db.delete(schema.profiles).where(eq(schema.profiles.id, ana.id));
    expect(await eventsOf(org.id)).toEqual([expect.objectContaining({ actorId: null, action: 'api_key_revoked' })]);
    expect((await listAuditLog(org.id, resolveAuditFilters({}))).events[0].actorName).toBeNull();

    await db.delete(schema.organizations).where(eq(schema.organizations.id, org.id));
    expect(await eventsOf(org.id)).toEqual([]);
  });
});
