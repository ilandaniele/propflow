import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin', staffRole: null as string | null }, allowed: true }));
vi.mock('@/lib/auth/guards', () => ({
  requireStaff: vi.fn(async () => {
    if (!auth.allowed) throw new Error('FORBIDDEN');
    return auth.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const storage = vi.hoisted(() => ({
  uploadFile: vi.fn(async (_bucket: string, path: string) => ({ path })),
  deleteImage: vi.fn(async () => undefined),
}));
vi.mock('@/lib/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage')>()),
  ...storage,
}));

const senders = vi.hoisted(() => ({
  sendEmail: vi.fn(async (_input: { to: string; subject: string; html: string }) => ({ success: true as boolean, error: undefined as string | undefined })),
  sendTemplate: vi.fn(async (_orgId: string, _input: { to: string; templateName: string; bodyParams: string[] }) => ({ success: true as boolean, error: undefined as string | undefined })),
}));
vi.mock('@/lib/notifications/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/email')>()),
  sendEmail: senders.sendEmail,
}));
vi.mock('@/lib/whatsapp', () => ({ getWhatsAppProvider: () => ({ sendTemplate: senders.sendTemplate }) }));

import { createLogEntry, markPackagePickedUp, registerPackage } from '@/app/actions/concierge';
import { PACKAGE_TEMPLATE } from '@/lib/concierge/notify';
import { listLogEntries, listPendingPackages, listUnitPackages } from '@/lib/concierge/queries';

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
  senders.sendEmail.mockClear();
  senders.sendTemplate.mockClear();
  storage.uploadFile.mockClear();
  auth.allowed = true;
});

function form(values: Record<string, string | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

type TenantSeed = Partial<typeof schema.tenants.$inferInsert> & { packagesEmail?: boolean };

async function seedBuilding() {
  const org = await seedOrg(db);
  const concierge = await seedProfile(db, org.id, { email: `conserje-${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  const [unit] = await db.insert(schema.units).values({ orgId: org.id, propertyId: property.id, label: '302' }).returning();
  return { orgId: org.id, conciergeId: concierge.id, propertyId: property.id, unitId: unit.id };
}

async function seedTenant(orgId: string, unitId: string, seed: TenantSeed = {}) {
  const profile = await seedProfile(db, orgId, { role: 'tenant', email: `t-${crypto.randomUUID()}@example.com` });
  const [tenant] = await db.insert(schema.tenants)
    .values({ orgId, fullName: 'Ana Pérez', unitId, profileId: profile.id, email: 'ana@example.com', ...seed })
    .returning();
  await db.insert(schema.contracts).values({
    orgId, tenantId: tenant.id, unitId, startDate: '2026-01-01', monthlyRent: '800.00', status: 'active',
  });
  if (seed.packagesEmail !== undefined) {
    await db.insert(schema.notificationPreferences).values({ orgId, profileId: profile.id, packagesEmail: seed.packagesEmail });
  }
  return { tenantId: tenant.id, profileId: profile.id };
}

function signInAs(orgId: string, userId: string) {
  auth.ctx = { userId, orgId, role: 'admin', staffRole: 'operations' };
}

async function packagesOf(unitId: string) {
  return db.select().from(schema.packages).where(eq(schema.packages.unitId, unitId));
}

describe('registerPackage', () => {
  it('stores the package and notifies the resident by portal inbox and WhatsApp', async () => {
    const b = await seedBuilding();
    const tenant = await seedTenant(b.orgId, b.unitId, { whatsappPhone: '+51999888777', whatsappOptIn: true });
    signInAs(b.orgId, b.conciergeId);

    const photo = new File([PNG], 'caja.png', { type: 'image/png' });
    const result = await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Olva', description: 'Caja mediana', photo }));

    expect(result.error).toBeUndefined();
    const [pkg] = await packagesOf(b.unitId);
    expect(pkg).toMatchObject({ orgId: b.orgId, carrier: 'Olva', receivedBy: b.conciergeId, pickedUpAt: null });
    expect(pkg.photoPath?.startsWith(`${b.orgId}/`)).toBe(true);
    expect(storage.uploadFile).toHaveBeenCalledOnce();

    const inbox = await db.select().from(schema.notificationInbox).where(eq(schema.notificationInbox.profileId, tenant.profileId));
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ type: 'package_received', relatedType: 'package', relatedId: pkg.id });

    expect(senders.sendTemplate).toHaveBeenCalledOnce();
    expect(senders.sendTemplate.mock.calls[0][1]).toMatchObject({
      to: '+51999888777', templateName: PACKAGE_TEMPLATE, bodyParams: ['Ana Pérez', 'Olva', '302'],
    });
    expect(senders.sendEmail).not.toHaveBeenCalled();
  });

  it('emails a tenant without WhatsApp opt-in and skips one who opted out of package mail', async () => {
    const b = await seedBuilding();
    await seedTenant(b.orgId, b.unitId, { email: 'mail@example.com' });
    await seedTenant(b.orgId, b.unitId, { email: 'quiet@example.com', packagesEmail: false });
    signInAs(b.orgId, b.conciergeId);

    expect((await registerPackage({}, form({ unit_id: b.unitId, carrier: 'DHL' }))).error).toBeUndefined();

    expect(senders.sendEmail).toHaveBeenCalledOnce();
    expect(senders.sendEmail.mock.calls[0][0].to).toBe('mail@example.com');
    expect(senders.sendTemplate).not.toHaveBeenCalled();
  });

  it('still registers when the unit has no active tenant', async () => {
    const b = await seedBuilding();
    signInAs(b.orgId, b.conciergeId);

    expect((await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Shalom' }))).error).toBeUndefined();
    expect(await packagesOf(b.unitId)).toHaveLength(1);
    expect(senders.sendEmail).not.toHaveBeenCalled();
  });

  it('denies a unit of another org without storing or notifying', async () => {
    const mine = await seedBuilding();
    const other = await seedBuilding();
    await seedTenant(other.orgId, other.unitId, { whatsappPhone: '+51911111111', whatsappOptIn: true });
    signInAs(mine.orgId, mine.conciergeId);

    const result = await registerPackage({}, form({ unit_id: other.unitId, carrier: 'Olva' }));

    expect(result.error?.code).toBe('NOT_FOUND');
    expect(await packagesOf(other.unitId)).toHaveLength(0);
    expect(senders.sendTemplate).not.toHaveBeenCalled();
    expect(senders.sendEmail).not.toHaveBeenCalled();
  });

  it('rejects callers without operations write access', async () => {
    const b = await seedBuilding();
    signInAs(b.orgId, b.conciergeId);
    auth.allowed = false;

    expect((await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Olva' }))).error?.code).toBe('UNAUTHORIZED');
    expect(await packagesOf(b.unitId)).toHaveLength(0);
  });

  it('rejects a photo that is not an image', async () => {
    const b = await seedBuilding();
    signInAs(b.orgId, b.conciergeId);
    const pdf = new File([new TextEncoder().encode('%PDF-1.4 x')], 'x.pdf', { type: 'application/pdf' });

    expect((await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Olva', photo: pdf }))).error?.code).toBe('VALIDATION_ERROR');
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });
});

describe('markPackagePickedUp', () => {
  it('records when and who picked it up, once', async () => {
    const b = await seedBuilding();
    signInAs(b.orgId, b.conciergeId);
    await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Olva' }));
    const [pkg] = await packagesOf(b.unitId);
    expect(await listPendingPackages(b.orgId)).toHaveLength(1);

    expect((await markPackagePickedUp({}, form({ id: pkg.id, picked_up_by: 'Luis Pérez' }))).error).toBeUndefined();

    const [done] = await packagesOf(b.unitId);
    expect(done.pickedUpBy).toBe('Luis Pérez');
    expect(done.pickedUpAt).toBeInstanceOf(Date);
    expect(done.pickupRecordedBy).toBe(b.conciergeId);
    expect(await listPendingPackages(b.orgId)).toHaveLength(0);

    expect((await markPackagePickedUp({}, form({ id: pkg.id, picked_up_by: 'Otro' }))).error?.code).toBe('NOT_FOUND');
    expect((await packagesOf(b.unitId))[0].pickedUpBy).toBe('Luis Pérez');
  });

  it('denies a package of another org', async () => {
    const mine = await seedBuilding();
    const other = await seedBuilding();
    signInAs(other.orgId, other.conciergeId);
    await registerPackage({}, form({ unit_id: other.unitId, carrier: 'Olva' }));
    const [pkg] = await packagesOf(other.unitId);

    signInAs(mine.orgId, mine.conciergeId);
    expect((await markPackagePickedUp({}, form({ id: pkg.id, picked_up_by: 'Intruso' }))).error?.code).toBe('NOT_FOUND');
    expect((await packagesOf(other.unitId))[0].pickedUpAt).toBeNull();
  });

  it('shows a unit only its own packages in the portal query', async () => {
    const b = await seedBuilding();
    const [otherUnit] = await db.insert(schema.units).values({ orgId: b.orgId, propertyId: b.propertyId, label: '401' }).returning();
    signInAs(b.orgId, b.conciergeId);
    await registerPackage({}, form({ unit_id: b.unitId, carrier: 'Olva' }));
    await registerPackage({}, form({ unit_id: otherUnit.id, carrier: 'DHL' }));

    expect((await listUnitPackages(b.orgId, { unitId: b.unitId, since: '2000-01-01' })).map((p) => p.carrier)).toEqual(['Olva']);
  });
});

describe('createLogEntry', () => {
  it('stores entries with an attachment and filters by date and shift', async () => {
    const b = await seedBuilding();
    signInAs(b.orgId, b.conciergeId);
    const pdf = new File([new TextEncoder().encode('%PDF-1.4 x')], 'acta.pdf', { type: 'application/pdf' });

    expect((await createLogEntry({}, form({ shift: 'morning', entry_date: '2026-12-01', body: 'Sin novedad', property_id: b.propertyId }))).error).toBeUndefined();
    expect((await createLogEntry({}, form({ shift: 'night', entry_date: '2026-12-05', body: 'Ruido en 302', attachment: pdf }))).error).toBeUndefined();
    expect(storage.uploadFile).toHaveBeenCalledOnce();

    const all = await listLogEntries(b.orgId, {});
    expect(all.map((e) => e.entryDate)).toEqual(['2026-12-05', '2026-12-01']);
    expect(all[0].attachmentName).toBe('acta.pdf');

    expect((await listLogEntries(b.orgId, { from: '2026-12-02', to: '2026-12-31' })).map((e) => e.body)).toEqual(['Ruido en 302']);
    expect((await listLogEntries(b.orgId, { shift: 'morning' })).map((e) => e.body)).toEqual(['Sin novedad']);
  });

  it('denies a property of another org', async () => {
    const mine = await seedBuilding();
    const other = await seedBuilding();
    signInAs(mine.orgId, mine.conciergeId);

    const result = await createLogEntry({}, form({ shift: 'morning', entry_date: '2026-12-01', body: 'x', property_id: other.propertyId }));
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(await listLogEntries(mine.orgId, {})).toHaveLength(0);
  });
});
