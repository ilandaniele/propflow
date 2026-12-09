import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedContract, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'tenant' as 'admin' | 'tenant', staffRole: null as string | null } }));
vi.mock('@/lib/auth/guards', () => ({
  requireUser: vi.fn(async () => auth.ctx),
  requireTenant: vi.fn(async () => {
    if (auth.ctx.role !== 'tenant') throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
  requireAdmin: vi.fn(async () => {
    if (auth.ctx.role !== 'admin') throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn(() => ({ success: true })),
  actionRateLimit: vi.fn(() => ({ success: true })),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/storage/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/index')>()),
  getSignedUrl: vi.fn(async (_bucket: string, path: string) => `https://signed.example/${path}`),
}));

import { GET as getUnitImageUrl } from '@/app/api/unit-image/route';
import { getUnitImagesTenant } from '@/app/actions/unit-images';
import { voteInPoll } from '@/app/actions/polls';
import { verifyTaskProofAdminOverride } from '@/app/actions/tasks';
import { publishAnnouncement } from '@/app/actions/ops';
import { handleTaskProof } from '@/lib/events/handlers/task-proof';
import { createUnit } from '@/app/actions/properties';
import { insertPoll } from '@/lib/polls/queries';
import { findPackagePhoto, listUnitPackages } from '@/lib/concierge/queries';
import { activeResidentProfileIds, residentOwnsUnit } from '@/lib/tenants/resident-units';
import { findTenantActiveUnit, sinceInstant } from '@/lib/visitors/queries';
import { listTenantAnnouncements } from '@/lib/announcements/queries';
import { limaToday } from '@/lib/document-expirations/status';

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

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

/** A resident whose tenant row still points at `unit` while their only contract there has `status`. */
async function seedResident(contractStatus: 'active' | 'terminated', startDate = '2024-06-01') {
  const org = await seedOrg(db);
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id);
  const profile = await seedProfile(db, org.id, { role: 'tenant', email: `resident-${org.id}@example.com` });
  const { tenant } = await seedContract(db, org.id, unit.id, { status: contractStatus, startDate });
  await db.update(schema.tenants).set({ profileId: profile.id, unitId: unit.id }).where(eq(schema.tenants.id, tenant.id));
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'tenant', staffRole: null };
  return { org, property, unit, profile, tenant };
}

function imageRequest(orgId: string, unitId: string) {
  return new NextRequest(`http://localhost/api/unit-image?path=${orgId}/${unitId}/photo.jpg`);
}

beforeEach(() => {
  auth.ctx = { userId: '', orgId: '', role: 'tenant', staffRole: null };
});

describe('residentOwnsUnit', () => {
  it('requires an active contract on the unit in the org', async () => {
    const active = await seedResident('active');
    expect(await residentOwnsUnit(active.org.id, active.profile.id, active.unit.id)).toBe(true);

    const ended = await seedResident('terminated');
    expect(await residentOwnsUnit(ended.org.id, ended.profile.id, ended.unit.id)).toBe(false);
    expect(await residentOwnsUnit(ended.org.id, active.profile.id, active.unit.id)).toBe(false);
  });
});

describe('unit images', () => {
  it('signs the image of a unit the resident holds an active contract on', async () => {
    const { org, unit } = await seedResident('active');
    const response = await getUnitImageUrl(imageRequest(org.id, unit.id));
    expect(response.status).toBe(200);
  });

  it('denies a former resident whose tenant row still points at the unit', async () => {
    const { org, unit } = await seedResident('terminated');
    const response = await getUnitImageUrl(imageRequest(org.id, unit.id));
    expect(response.status).toBe(404);
  });

  it('lists no gallery for a former resident', async () => {
    const { org, unit } = await seedResident('terminated');
    await db.insert(schema.unitImages).values({
      orgId: org.id,
      unitId: unit.id,
      storagePath: `${org.id}/${unit.id}/a.jpg`,
      filename: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 10,
    });
    expect(await getUnitImagesTenant()).toEqual({ data: [] });
  });
});

describe('polls', () => {
  it('refuses a vote from a resident without an active contract', async () => {
    const { org, profile } = await seedResident('terminated');
    const pollId = await insertPoll({ orgId: org.id, createdBy: profile.id, question: '¿Pintamos?', options: ['Sí', 'No'], closesAt: null });
    const [option] = await db.select().from(schema.pollOptions).where(eq(schema.pollOptions.pollId, pollId));

    const result = await voteInPoll({ data: undefined }, form({ poll_id: pollId, option_id: option.id }));
    expect(result).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(await db.select().from(schema.pollVotes).where(eq(schema.pollVotes.pollId, pollId))).toHaveLength(0);
  });
});

describe('package photos', () => {
  it('hides packages the unit received before the resident moved in', async () => {
    const { org, unit } = await seedResident('active', '2024-06-01');
    const [before, after] = await db.insert(schema.packages).values([
      { orgId: org.id, unitId: unit.id, carrier: 'Olva', photoPath: `${org.id}/old.jpg`, receivedAt: new Date('2024-05-20T12:00:00Z') },
      { orgId: org.id, unitId: unit.id, carrier: 'DHL', photoPath: `${org.id}/new.jpg`, receivedAt: new Date('2024-06-02T12:00:00Z') },
    ]).returning();
    const resident = { unitId: unit.id, since: '2024-06-01' };

    expect((await listUnitPackages(org.id, resident)).map((p) => p.carrier)).toEqual(['DHL']);
    expect(await findPackagePhoto(org.id, before.id, resident)).toBeNull();
    expect(await findPackagePhoto(org.id, after.id, resident)).toBe(`${org.id}/new.jpg`);
  });
});

describe('package floor', () => {
  async function seedTenantOnUnit(starts: Array<{ startDate: string; status: string }>) {
    const org = await seedOrg(db);
    const property = await seedProperty(db, org.id);
    const unit = await seedUnit(db, org.id, property.id);
    const profile = await seedProfile(db, org.id, { role: 'tenant', email: `floor-${org.id}@example.com` });
    const [tenant] = await db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Renewer', profileId: profile.id }).returning();
    await db.insert(schema.contracts).values(starts.map((contract) => ({ orgId: org.id, tenantId: tenant.id, unitId: unit.id, monthlyRent: '800.00', ...contract })));
    return { org, unit, profile };
  }

  it('keeps the resident own packages after a renewal that starts in the future', async () => {
    const { org, unit, profile } = await seedTenantOnUnit([
      { startDate: '2024-01-01', status: 'terminated' },
      { startDate: '2099-01-01', status: 'active' },
    ]);
    await db.insert(schema.packages).values([
      { orgId: org.id, unitId: unit.id, carrier: 'Before', receivedAt: new Date('2023-12-15T12:00:00Z') },
      { orgId: org.id, unitId: unit.id, carrier: 'During', receivedAt: new Date('2024-06-02T12:00:00Z') },
    ]);

    const resident = await findTenantActiveUnit(org.id, profile.id);
    expect(resident?.since).toBe('2024-01-01');
    expect((await listUnitPackages(org.id, resident!)).map((p) => p.carrier)).toEqual(['During']);
  });

  it('never sets the floor later than today in Lima', async () => {
    const { org, unit, profile } = await seedTenantOnUnit([{ startDate: '2099-01-01', status: 'active' }]);
    await db.insert(schema.packages).values({ orgId: org.id, unitId: unit.id, carrier: 'Today', receivedAt: new Date() });

    const resident = await findTenantActiveUnit(org.id, profile.id);
    expect(resident?.since).toBe(limaToday());
    expect((await listUnitPackages(org.id, resident!)).map((p) => p.carrier)).toEqual(['Today']);
  });

  it('starts the floor at Lima midnight', async () => {
    expect(sinceInstant('2026-03-01').toISOString()).toBe('2026-03-01T05:00:00.000Z');
    const { org, unit } = await seedResident('active', '2026-03-01');
    await db.insert(schema.packages).values([
      { orgId: org.id, unitId: unit.id, carrier: 'LimaEvening', receivedAt: new Date('2026-03-01T03:00:00Z') },
      { orgId: org.id, unitId: unit.id, carrier: 'LimaMorning', receivedAt: new Date('2026-03-01T06:00:00Z') },
    ]);

    expect((await listUnitPackages(org.id, { unitId: unit.id, since: '2026-03-01' })).map((p) => p.carrier)).toEqual(['LimaMorning']);
  });
});

describe('announcements', () => {
  it('notifies only tenants with an active contract on the unit or property', async () => {
    const org = await seedOrg(db);
    const property = await seedProperty(db, org.id);
    const unit = await seedUnit(db, org.id, property.id);
    const otherProperty = await seedProperty(db, org.id);
    const otherUnit = await seedUnit(db, org.id, otherProperty.id);
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    const resident = async (label: string, unitId: string, status: string) => {
      const profile = await seedProfile(db, org.id, { role: 'tenant', email: `${label}-${org.id}@example.com` });
      const [tenant] = await db.insert(schema.tenants).values({ orgId: org.id, fullName: label, profileId: profile.id, unitId }).returning();
      await db.insert(schema.contracts).values({ orgId: org.id, tenantId: tenant.id, unitId, startDate: '2024-01-01', monthlyRent: '800.00', status });
      return profile.id;
    };
    const current = await resident('current', unit.id, 'active');
    const former = await resident('former', unit.id, 'terminated');
    const elsewhere = await resident('elsewhere', otherUnit.id, 'active');

    expect(await activeResidentProfileIds(org.id, { unitId: unit.id })).toEqual([current]);
    expect(await activeResidentProfileIds(org.id, { propertyId: property.id })).toEqual([current]);
    expect(await activeResidentProfileIds(org.id, { propertyId: otherProperty.id })).toEqual([elsewhere]);

    auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };
    const [announcement] = await db.insert(schema.announcements).values({
      orgId: org.id, createdBy: admin.id, title: 'Water cut', body: 'Tomorrow', audience: 'property', propertyId: property.id,
    }).returning();
    expect(await publishAnnouncement({ data: undefined }, form({ id: announcement.id }))).toEqual({ data: undefined });

    const inbox = await db.select().from(schema.notificationInbox).where(eq(schema.notificationInbox.relatedId, announcement.id));
    expect(inbox.map((row) => row.profileId)).toEqual([current]);
    expect(inbox.map((row) => row.profileId)).not.toContain(former);
  });

  it('targets the portal audience from the active contract, not the tenant row', async () => {
    const { org, unit, profile } = await seedResident('active');
    const former = await seedResident('terminated');
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    await db.insert(schema.announcements).values([
      { orgId: org.id, createdBy: admin.id, title: 'Unit only', body: 'x', audience: 'unit', unitId: unit.id, publishedAt: new Date('2025-01-01') },
      { orgId: former.org.id, createdBy: (await seedProfile(db, former.org.id, { email: `a-${former.org.id}@example.com` })).id, title: 'Former unit', body: 'x', audience: 'unit', unitId: former.unit.id, publishedAt: new Date('2025-01-01') },
    ]);
    const audienceOf = async (orgId: string, profileId: string) => {
      const tenantUnit = await findTenantActiveUnit(orgId, profileId);
      return listTenantAnnouncements(orgId, { propertyId: tenantUnit?.propertyId ?? null, unitId: tenantUnit?.unitId ?? null });
    };

    expect((await audienceOf(org.id, profile.id)).map((a) => a.title)).toEqual(['Unit only']);
    expect(await audienceOf(former.org.id, former.profile.id)).toEqual([]);
  });
});

describe('task proofs', () => {
  it('refuses to accept a proof against a task it does not belong to', async () => {
    const { org, tenant } = await seedResident('active');
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    const [taskA, taskB] = await db.insert(schema.tenantTasks).values([
      { orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'A', dueAt: new Date() },
      { orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'B', dueAt: new Date() },
    ]).returning();
    const [proof] = await db.insert(schema.taskProofs).values({ orgId: org.id, taskId: taskA.id, imagePath: `${org.id}/p.jpg` }).returning();
    auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };

    const result = await verifyTaskProofAdminOverride({ data: undefined }, form({ proof_id: proof.id, task_id: taskB.id, decision: 'accepted' }));
    expect(result).toMatchObject({ error: { code: 'NOT_FOUND' } });
    const [b] = await db.select().from(schema.tenantTasks).where(eq(schema.tenantTasks.id, taskB.id));
    expect(b.status).toBe('pending');
  });

  it.each(['completed', 'cancelled'])('refuses an override on a %s task and changes nothing', async (status) => {
    const { org, tenant } = await seedResident('active');
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    const [task] = await db.insert(schema.tenantTasks).values({ orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'A', dueAt: new Date(), status }).returning();
    const [proof] = await db.insert(schema.taskProofs).values({ orgId: org.id, taskId: task.id, imagePath: `${org.id}/p.jpg` }).returning();
    auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };

    const result = await verifyTaskProofAdminOverride({ data: undefined }, form({ proof_id: proof.id, task_id: task.id, decision: 'accepted' }));
    expect(result).toMatchObject({ error: { code: 'CONFLICT' } });
    const [after] = await db.select().from(schema.taskProofs).where(eq(schema.taskProofs.id, proof.id));
    expect(after.adminDecision).toBeNull();
    const [unchanged] = await db.select().from(schema.tenantTasks).where(eq(schema.tenantTasks.id, task.id));
    expect(unchanged.status).toBe(status);
  });

  it('completes the task and records the decision in one override', async () => {
    const { org, tenant } = await seedResident('active');
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    const [task] = await db.insert(schema.tenantTasks).values({ orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'A', dueAt: new Date() }).returning();
    const [proof] = await db.insert(schema.taskProofs).values({ orgId: org.id, taskId: task.id, imagePath: `${org.id}/p.jpg` }).returning();
    auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };

    expect(await verifyTaskProofAdminOverride({ data: undefined }, form({ proof_id: proof.id, task_id: task.id, decision: 'accepted' }))).toEqual({ data: undefined });
    const [done] = await db.select().from(schema.tenantTasks).where(eq(schema.tenantTasks.id, task.id));
    expect(done.status).toBe('completed');
  });

  it('ignores an event whose proof belongs to another task', async () => {
    const { org, tenant } = await seedResident('active');
    const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
    const [taskA, taskB] = await db.insert(schema.tenantTasks).values([
      { orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'A', dueAt: new Date() },
      { orgId: org.id, tenantId: tenant.id, createdBy: admin.id, taskType: 'cleanup', title: 'B', dueAt: new Date() },
    ]).returning();
    const [proof] = await db.insert(schema.taskProofs).values({ orgId: org.id, taskId: taskA.id, imagePath: `${org.id}/p.jpg` }).returning();

    await handleTaskProof({ orgId: org.id, taskId: taskB.id, proofId: proof.id, tenantId: tenant.id } as Parameters<typeof handleTaskProof>[0]);
    const [after] = await db.select().from(schema.taskProofs).where(eq(schema.taskProofs.id, proof.id));
    expect(after.aiVerdict).toBeNull();
    const [b] = await db.select().from(schema.tenantTasks).where(eq(schema.tenantTasks.id, taskB.id));
    expect(b.status).toBe('pending');
  });
});

describe('createUnit', () => {
  it('refuses a property from another org', async () => {
    const own = await seedOrg(db);
    const other = await seedOrg(db);
    const foreign = await seedProperty(db, other.id);
    const admin = await seedProfile(db, own.id, { email: `admin-${own.id}@example.com` });
    auth.ctx = { userId: admin.id, orgId: own.id, role: 'admin', staffRole: null };

    const result = await createUnit({ data: undefined }, form({ property_id: foreign.id, label: 'X-9' }));
    expect(result).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(await db.select().from(schema.units).where(eq(schema.units.propertyId, foreign.id))).toHaveLength(0);
  });
});

describe('reminders constraints', () => {
  it('accepts the task reminder the engine writes and still rejects unknown types', async () => {
    const org = await seedOrg(db);
    const base = { orgId: org.id, targetId: crypto.randomUUID(), scheduledFor: '2026-01-01' };
    await expect(db.insert(schema.reminders).values({ ...base, type: 'task_reminder', targetType: 'tenant_task', channel: 'whatsapp' })).resolves.toBeDefined();
    await expect(db.insert(schema.reminders).values({ ...base, type: 'bogus', targetType: 'tenant_task', channel: 'whatsapp' })).rejects.toThrow();
  });
});
