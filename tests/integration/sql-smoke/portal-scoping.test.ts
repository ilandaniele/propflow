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
import { createUnit } from '@/app/actions/properties';
import { insertPoll } from '@/lib/polls/queries';
import { findPackagePhoto, listUnitPackages } from '@/lib/concierge/queries';
import { residentOwnsUnit } from '@/lib/tenants/resident-units';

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
