/**
 * Real-SQL checks for the security review of the community profiles PR: tenant
 * self-registration cannot be used to probe emails or duplicate a record, and
 * admin writes reject ids that belong to another org.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const state = vi.hoisted(() => ({
  session: null as null | { user: { id: string; email?: string | null } },
  ctx: { userId: '', orgId: '', role: 'admin', staffRole: null as string | null },
}));
vi.mock('@/auth', () => ({ auth: vi.fn(async () => state.session) }));
vi.mock('@/lib/auth/guards', () => ({
  requireUser: vi.fn(async () => state.ctx),
  canStaffWrite: vi.fn(() => true),
}));
vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn(() => ({ success: true })),
  actionRateLimit: vi.fn(() => ({ success: true })),
  getClientIp: vi.fn(() => '127.0.0.1'),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/storage', () => ({ uploadFile: vi.fn() }));

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

async function seedAccount(orgId: string, email: string) {
  const [user] = await db.insert(schema.users).values({ id: crypto.randomUUID(), email }).returning();
  const profile = await seedProfile(db, orgId, { id: user.id, userId: user.id, role: 'tenant', email });
  return { user, profile };
}

const registration = (overrides: Record<string, unknown> = {}) => new NextRequest('http://localhost:3000/api/tenant/register', {
  method: 'POST',
  body: JSON.stringify({
    first_name: 'Ana', last_name: 'Perez', email: 'whatever@example.com', phone: '999888777', dni: '12345678', birth_date: '1990-01-01',
    terms_accepted: true, privacy_accepted: true, ...overrides,
  }),
});

const tenantsOf = (orgId: string) => db.select().from(schema.tenants).where(eq(schema.tenants.orgId, orgId));

describe('POST /api/tenant/register (real SQL)', () => {
  it('stores the session email, not the one in the body', async () => {
    const { POST } = await import('@/app/api/tenant/register/route');
    const org = await seedOrg(db);
    const { user } = await seedAccount(org.id, 'Ana@Example.com');
    state.session = { user: { id: user.id, email: 'Ana@Example.com' } };

    const res = await POST(registration({ email: 'victim@example.com' }));
    expect(res.status).toBe(200);
    const rows = await tenantsOf(org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: 'ana@example.com', profileId: user.id });
  });

  it('answers a second registration like the first without creating another row', async () => {
    const { POST } = await import('@/app/api/tenant/register/route');
    const org = await seedOrg(db);
    const { user } = await seedAccount(org.id, 'dup@example.com');
    state.session = { user: { id: user.id, email: 'dup@example.com' } };

    const first = await POST(registration());
    const second = await POST(registration());
    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await second.json()).toEqual(await first.json());
    expect(await tenantsOf(org.id)).toHaveLength(1);
  });

  it('does not reveal whether a body email already belongs to another tenant', async () => {
    const { POST } = await import('@/app/api/tenant/register/route');
    const org = await seedOrg(db);
    await db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Existing', email: 'taken@example.com' });
    const { user } = await seedAccount(org.id, 'fresh@example.com');
    state.session = { user: { id: user.id, email: 'fresh@example.com' } };

    const probed = await POST(registration({ email: 'taken@example.com' }));
    expect(probed.status).toBe(200);
    const [mine] = await db.select().from(schema.tenants).where(eq(schema.tenants.profileId, user.id));
    expect(mine.email).toBe('fresh@example.com');
  });
});

describe('admin references are org scoped (real SQL)', () => {
  async function seedTwoOrgs() {
    const org = await seedOrg(db);
    const other = await seedOrg(db);
    const admin = await seedProfile(db, org.id, { email: `a-${org.id}@example.com` });
    const property = await seedProperty(db, org.id);
    const unit = await seedUnit(db, org.id, property.id);
    const [tenant] = await db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Mine' }).returning();
    const foreignProperty = await seedProperty(db, other.id);
    const foreignUnit = await seedUnit(db, other.id, foreignProperty.id);
    const [foreignTenant] = await db.insert(schema.tenants).values({ orgId: other.id, fullName: 'Foreign' }).returning();
    state.ctx = { userId: admin.id, orgId: org.id, role: 'admin', staffRole: null };
    return { org, property, unit, tenant, foreignProperty, foreignUnit, foreignTenant };
  }

  const incident = (extra: Record<string, string>) => form({ title: 'Fuga', description: 'Baño', category: 'plumbing', priority: 'medium', ...extra });

  it('createIncident rejects a tenant, unit or property of another org and accepts the own ones', async () => {
    const { createIncident } = await import('@/app/actions/incidents');
    const { org, property, unit, tenant, foreignProperty, foreignUnit, foreignTenant } = await seedTwoOrgs();

    for (const extra of [{ tenant_id: foreignTenant.id }, { unit_id: foreignUnit.id }, { property_id: foreignProperty.id }]) {
      expect((await createIncident({}, incident(extra))).error?.code).toBe('NOT_FOUND');
    }
    expect(await db.select().from(schema.incidents).where(eq(schema.incidents.orgId, org.id))).toEqual([]);

    expect((await createIncident({}, incident({ tenant_id: tenant.id, unit_id: unit.id, property_id: property.id }))).error).toBeUndefined();
    expect(await db.select().from(schema.incidents).where(eq(schema.incidents.orgId, org.id))).toHaveLength(1);
  });

  it('createIncident is rate limited like the other mutations', async () => {
    const { createIncident } = await import('@/app/actions/incidents');
    const { mutationRateLimit } = await import('@/lib/ratelimit');
    await seedTwoOrgs();
    vi.mocked(mutationRateLimit).mockReturnValueOnce({ success: false } as ReturnType<typeof mutationRateLimit>);
    expect((await createIncident({}, incident({}))).error?.code).toBe('RATE_LIMITED');
  });

  it('createVisitorLog (admin) rejects ids of another org', async () => {
    const { createVisitorLog } = await import('@/app/actions/visitors');
    const { org, property, unit, tenant, foreignProperty, foreignUnit, foreignTenant } = await seedTwoOrgs();
    const visit = (extra: Record<string, string>) => form({ visitor_name: 'Visita', visit_date: '2026-04-15', ...extra });

    for (const extra of [{ host_tenant_id: foreignTenant.id }, { unit_id: foreignUnit.id }, { property_id: foreignProperty.id }]) {
      expect((await createVisitorLog({}, visit(extra))).error?.code).toBe('NOT_FOUND');
    }
    expect(await db.select().from(schema.visitorLogs).where(eq(schema.visitorLogs.orgId, org.id))).toEqual([]);

    expect((await createVisitorLog({}, visit({ host_tenant_id: tenant.id, unit_id: unit.id, property_id: property.id }))).error).toBeUndefined();
    expect(await db.select().from(schema.visitorLogs).where(and(eq(schema.visitorLogs.orgId, org.id), eq(schema.visitorLogs.unitId, unit.id)))).toHaveLength(1);
  });
});
