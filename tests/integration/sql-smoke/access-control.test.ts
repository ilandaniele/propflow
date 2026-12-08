import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedContract, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin', staffRole: 'operations' as string | null }, allowed: true }));
vi.mock('@/lib/auth/guards', () => ({
  requireStaff: vi.fn(async () => {
    if (!auth.allowed) throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { verifyAccessCode } from '@/app/actions/access-control';
import { findResidentContract, listAccessEntries } from '@/lib/access-control/queries';
import { encodeAccessToken } from '@/lib/access-control/token';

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
});

async function seedBuilding(contract: Partial<typeof schema.contracts.$inferInsert> = {}) {
  const org = await seedOrg(db);
  const concierge = await seedProfile(db, org.id, { email: `conserje-${crypto.randomUUID()}@example.com` });
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id, { label: '501' });
  const seeded = await seedContract(db, org.id, unit.id, contract);
  return { orgId: org.id, conciergeId: concierge.id, unitId: unit.id, contractId: seeded.contract.id, tenantId: seeded.tenant.id };
}

function scanAs(orgId: string, userId: string) {
  auth.ctx = { userId, orgId, role: 'admin', staffRole: 'operations' };
}

function form(code: string) {
  const data = new FormData();
  data.set('code', code);
  return data;
}

async function entriesOf(orgId: string) {
  return db.select().from(schema.accessEntries).where(eq(schema.accessEntries.orgId, orgId));
}

describe('verifyAccessCode', () => {
  it('grants an active contract and logs the entry', async () => {
    const b = await seedBuilding();
    scanAs(b.orgId, b.conciergeId);

    const url = `http://localhost:3000/dashboard/concierge/access?code=${encodeAccessToken(b.orgId, b.contractId)}`;
    const result = await verifyAccessCode({}, form(url));

    expect(result.data).toEqual({ result: 'granted', tenantName: 'Smoke Tenant', unitLabel: '501' });
    const [entry] = await entriesOf(b.orgId);
    expect(entry).toMatchObject({ contractId: b.contractId, tenantId: b.tenantId, unitId: b.unitId, method: 'qr', result: 'granted', reason: null, scannedBy: b.conciergeId });
  });

  it('rejects a contract whose status is no longer active', async () => {
    const b = await seedBuilding({ status: 'expired', endDate: '2025-01-01' });
    scanAs(b.orgId, b.conciergeId);

    const result = await verifyAccessCode({}, form(encodeAccessToken(b.orgId, b.contractId)));

    expect(result.data).toMatchObject({ result: 'denied', reason: 'contract_inactive' });
    const [entry] = await entriesOf(b.orgId);
    expect(entry).toMatchObject({ contractId: b.contractId, result: 'denied', reason: 'contract_inactive' });
  });

  it('rejects an active-status contract whose end date has passed', async () => {
    const b = await seedBuilding({ startDate: '2024-01-01', endDate: '2025-01-01' });
    scanAs(b.orgId, b.conciergeId);

    const result = await verifyAccessCode({}, form(encodeAccessToken(b.orgId, b.contractId)));

    expect(result.data).toMatchObject({ result: 'denied', reason: 'contract_inactive' });
  });

  it('rejects a code issued by another org', async () => {
    const home = await seedBuilding();
    const other = await seedBuilding();
    scanAs(home.orgId, home.conciergeId);

    const result = await verifyAccessCode({}, form(encodeAccessToken(other.orgId, other.contractId)));

    expect(result.data).toEqual({ result: 'denied', reason: 'invalid_code' });
    const [entry] = await entriesOf(home.orgId);
    expect(entry).toMatchObject({ contractId: null, tenantId: null, result: 'denied', reason: 'invalid_code' });
    expect(await entriesOf(other.orgId)).toHaveLength(0);
  });

  it('does not resolve another org contract even with a validly signed code', async () => {
    const home = await seedBuilding();
    const other = await seedBuilding();
    scanAs(home.orgId, home.conciergeId);

    const result = await verifyAccessCode({}, form(encodeAccessToken(home.orgId, other.contractId)));

    expect(result.data).toEqual({ result: 'denied', reason: 'contract_not_found' });
    const [entry] = await entriesOf(home.orgId);
    expect(entry.contractId).toBeNull();
  });

  it('refuses callers without operations write access and logs nothing', async () => {
    const b = await seedBuilding();
    scanAs(b.orgId, b.conciergeId);
    auth.allowed = false;

    const result = await verifyAccessCode({}, form(encodeAccessToken(b.orgId, b.contractId)));

    expect(result.error?.code).toBe('UNAUTHORIZED');
    expect(await entriesOf(b.orgId)).toHaveLength(0);
  });
});

describe('access queries', () => {
  it('finds the resident active contract only inside their org', async () => {
    const b = await seedBuilding();
    const profile = await seedProfile(db, b.orgId, { role: 'tenant', email: `r-${crypto.randomUUID()}@example.com` });
    await db.update(schema.tenants).set({ profileId: profile.id }).where(eq(schema.tenants.id, b.tenantId));
    const other = await seedOrg(db);

    expect(await findResidentContract(b.orgId, profile.id)).toMatchObject({ contractId: b.contractId, unitLabel: '501' });
    expect(await findResidentContract(other.id, profile.id)).toBeNull();
  });

  it('lists only the org entries', async () => {
    const home = await seedBuilding();
    const other = await seedBuilding();
    scanAs(other.orgId, other.conciergeId);
    await verifyAccessCode({}, form(encodeAccessToken(other.orgId, other.contractId)));

    expect(await listAccessEntries(home.orgId)).toHaveLength(0);
    const [entry] = await listAccessEntries(other.orgId, { contractId: other.contractId });
    expect(entry).toMatchObject({ result: 'granted', tenantName: 'Smoke Tenant', unitLabel: '501' });
  });
});
