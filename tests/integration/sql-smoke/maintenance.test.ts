import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: null as null | { userId: string; orgId: string; role: string } }));
vi.mock('@/lib/auth/guards', () => ({
  requireStaff: vi.fn(async () => {
    if (!auth.ctx) throw new Error('UNAUTHORIZED');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
const upload = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/storage', () => ({ uploadFile: upload }));

import { createMaintenanceRequest, generatePreventiveOrders, setMaintenanceStatus } from '@/app/actions/maintenance';
import { generateDueOrders } from '@/lib/maintenance/orders';
import { listMaintenanceOrders, maintenanceIndicators } from '@/lib/maintenance/queries';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

function form(values: Record<string, string | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function seedStaff() {
  const org = await seedOrg(db);
  const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id);
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin' };
  return { org, admin, property, unit };
}

const request = (location: string, extra: Record<string, string | File> = {}) =>
  createMaintenanceRequest(null, form({ title: 'Fuga en baño', description: 'Gotea el lavatorio', category: 'plumbing', priority: 'high', location, ...extra }));

async function seedPlan(orgId: string, propertyId: string, startsOn: string) {
  const [asset] = await db.insert(schema.assets).values({ orgId, propertyId, name: `Bomba ${crypto.randomUUID()}`, category: 'pump' }).returning();
  const [task] = await db.insert(schema.assetTasks).values({ orgId, assetId: asset.id, title: 'Revisión', frequencyMonths: 3, startsOn }).returning();
  return task;
}

describe('maintenance module (real SQL)', () => {
  it('creates requests for a unit and for common areas, with photo and assignee', async () => {
    const { org, admin, property, unit } = await seedStaff();
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'leak.jpg', { type: 'image/jpeg' });

    const forUnit = await request(`unit:${unit.id}`, { assigned_to: admin.id, photo });
    const common = await request(`property:${property.id}`);
    expect(forUnit.data?.id).toBeTruthy();
    expect(common.data?.id).toBeTruthy();
    expect(upload).toHaveBeenCalledTimes(1);

    const [unitRow] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, forUnit.data!.id));
    expect(unitRow).toMatchObject({ orgId: org.id, unitId: unit.id, propertyId: property.id, assignedTo: admin.id, status: 'pending' });
    expect(unitRow.photoPath).toMatch(new RegExp(`^${org.id}/${unitRow.id}/`));

    const [commonRow] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, common.data!.id));
    expect(commonRow).toMatchObject({ unitId: null, propertyId: property.id });

    const history = await listMaintenanceOrders(org.id, { unitId: unit.id });
    expect(history.map((row) => row.id)).toEqual([forUnit.data!.id]);
  });

  it('rejects other orgs locations and assignees, bad input and anonymous callers', async () => {
    const { property } = await seedStaff();
    const otherOrg = await seedOrg(db);
    const foreignProperty = await seedProperty(db, otherOrg.id);
    const foreignUnit = await seedUnit(db, otherOrg.id, foreignProperty.id);
    const foreignAdmin = await seedProfile(db, otherOrg.id, { email: `x-${otherOrg.id}@example.com` });

    expect((await request(`unit:${foreignUnit.id}`)).error?.code).toBe('NOT_FOUND');
    expect((await request(`property:${foreignProperty.id}`)).error?.code).toBe('NOT_FOUND');
    expect((await request(`property:${property.id}`, { assigned_to: foreignAdmin.id })).error?.code).toBe('NOT_FOUND');
    expect((await request('garden:1')).error?.code).toBe('VALIDATION_ERROR');
    const bigPhoto = new File([new Uint8Array(6 * 1024 * 1024)], 'big.jpg', { type: 'image/jpeg' });
    expect((await request(`property:${property.id}`, { photo: bigPhoto })).error?.code).toBe('VALIDATION_ERROR');

    auth.ctx = null;
    expect((await request(`property:${property.id}`)).error?.code).toBe('UNAUTHORIZED');
  });

  it('moves status through allowed transitions, records history and blocks cross-org changes', async () => {
    const { org, property } = await seedStaff();
    const id = (await request(`property:${property.id}`)).data!.id;
    const setStatus = (status: string) => setMaintenanceStatus(null, form({ id, status }));

    expect((await setStatus('in_progress')).error).toBeUndefined();
    expect((await setStatus('solved')).error).toBeUndefined();
    expect((await setStatus('pending')).error?.code).toBe('CONFLICT');

    const [row] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, id));
    expect(row.status).toBe('solved');
    expect(row.resolvedAt).toBeInstanceOf(Date);

    const events = await db.select().from(schema.incidentStatusEvents).where(eq(schema.incidentStatusEvents.incidentId, id));
    expect(events.map((event) => event.toStatus).sort()).toEqual(['in_progress', 'solved']);

    expect((await setStatus('in_progress')).error).toBeUndefined();
    const [reopened] = await db.select().from(schema.incidents).where(eq(schema.incidents.id, id));
    expect(reopened.resolvedAt).toBeNull();

    await seedStaff();
    expect((await setStatus('solved')).error?.code).toBe('NOT_FOUND');
    expect((await maintenanceIndicators(org.id, new Date())).inProgress).toBe(1);
  });

  it('generates preventive orders when due, once, and logs the plan when resolved', async () => {
    const { org, property } = await seedStaff();
    const task = await seedPlan(org.id, property.id, '2026-01-10');
    const otherOrg = await seedOrg(db);
    await seedPlan(otherOrg.id, (await seedProperty(db, otherOrg.id)).id, '2026-01-10');

    const first = await generatePreventiveOrders(null, new FormData());
    expect(first.data?.created).toBe(1);
    expect((await generatePreventiveOrders(null, new FormData())).data?.created).toBe(0);

    const [order] = await listMaintenanceOrders(org.id, { kind: 'preventive' });
    expect(order).toMatchObject({ dueOn: '2026-01-10', status: 'pending', propertyName: property.name });
    expect(await listMaintenanceOrders(otherOrg.id)).toEqual([]);
    expect((await maintenanceIndicators(org.id, new Date('2026-02-01T00:00:00Z'))).preventiveOverdue).toBe(1);

    expect((await setMaintenanceStatus(null, form({ id: order.id, status: 'solved' }))).error).toBeUndefined();
    const logs = await db.select().from(schema.assetTaskLogs).where(eq(schema.assetTaskLogs.taskId, task.id));
    expect(logs).toHaveLength(1);

    await setMaintenanceStatus(null, form({ id: order.id, status: 'in_progress' }));
    await setMaintenanceStatus(null, form({ id: order.id, status: 'solved' }));
    expect(await db.select().from(schema.assetTaskLogs).where(eq(schema.assetTaskLogs.taskId, task.id))).toHaveLength(1);

    const today = new Date().toISOString().slice(0, 10);
    expect((await generateDueOrders(today, org.id)).created).toBe(0);
  });
});
