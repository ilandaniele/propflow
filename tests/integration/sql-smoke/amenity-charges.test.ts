import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { currentMonth } from '@/lib/finance/month';
import { shiftDate } from '@/lib/amenities/slot-math';
import { limaToday } from '@/lib/document-expirations/status';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' } }));
vi.mock('@/lib/auth/guards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/guards')>()),
  requireAdmin: vi.fn(async () => {
    if (auth.ctx.role !== 'admin') throw new Error('FORBIDDEN');
    return { staffRole: null, ...auth.ctx };
  }),
  requireUser: vi.fn(async () => ({ staffRole: null, ...auth.ctx })),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { bookAmenity, cancelAmenityBooking, createAmenity, updateAmenityRules } from '@/app/actions/amenities';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const FUTURE = '2099-01-10';

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function seedTenant(orgId: string, propertyId: string, label: string) {
  const profile = await seedProfile(db, orgId, { role: 'tenant', email: `${label}-${orgId}@example.com` });
  const [unit] = await db.insert(schema.units).values({ orgId, propertyId, label }).returning();
  const [tenant] = await db.insert(schema.tenants).values({ orgId, fullName: `Tenant ${label}`, unitId: unit.id, profileId: profile.id }).returning();
  const [contract] = await db.insert(schema.contracts).values({ orgId, tenantId: tenant.id, unitId: unit.id, startDate: '2026-01-01', monthlyRent: '800.00' }).returning();
  return { profileId: profile.id, tenantId: tenant.id, unitId: unit.id, contractId: contract.id };
}

async function seedPricedSpace(rules: Record<string, string> = {}) {
  const org = await seedOrg(db);
  const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.com` });
  const property = await seedProperty(db, org.id);
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin' };
  const created = await createAmenity(null, form({
    property_id: property.id, name: 'SUM', open_time: '10:00', close_time: '22:00', slot_minutes: '120',
    fee: '80', deposit: '120.50', cancel_hours: '24', ...rules,
  }));
  expect(created.error).toBeUndefined();
  return { org, admin, property, amenityId: created.data!.amenityId };
}

const asTenant = (orgId: string, profileId: string) => { auth.ctx = { userId: profileId, orgId, role: 'tenant' }; };
const book = (amenityId: string, startTime: string, extra: Record<string, string> = {}) =>
  bookAmenity(null, form({ amenity_id: amenityId, booked_on: FUTURE, start_time: startTime, ...extra }));
const cancel = (bookingId: string) => cancelAmenityBooking(null, form({ id: bookingId }));

const bookingRow = async (id: string) => (await db.select().from(schema.amenityBookings).where(eq(schema.amenityBookings.id, id)))[0];
const chargesOf = (contractId: string) => db.select().from(schema.charges).where(eq(schema.charges.contractId, contractId));

describe('priced common-area bookings (real SQL)', () => {
  it('stores fee, deposit and rules per space and lets only same-org admins change them', async () => {
    const { org, property, amenityId } = await seedPricedSpace({ monthly_limit: '3' });
    const adminCtx = { ...auth.ctx };
    const [stored] = await db.select().from(schema.amenities).where(eq(schema.amenities.id, amenityId));
    expect(stored).toMatchObject({ fee: '80.00', deposit: '120.50', cancelHours: 24, monthlyLimit: 3 });

    expect((await updateAmenityRules(null, form({ id: amenityId, fee: '50', deposit: '0', cancel_hours: '48', monthly_limit: '' }))).error).toBeUndefined();
    const [updated] = await db.select().from(schema.amenities).where(eq(schema.amenities.id, amenityId));
    expect(updated).toMatchObject({ fee: '50.00', deposit: '0.00', cancelHours: 48, monthlyLimit: null });

    const strangerOrg = await seedOrg(db);
    const strangerAdmin = await seedProfile(db, strangerOrg.id, { email: `admin-${strangerOrg.id}@example.com` });
    auth.ctx = { userId: strangerAdmin.id, orgId: strangerOrg.id, role: 'admin' };
    expect((await updateAmenityRules(null, form({ id: amenityId, fee: '1' }))).error?.code).toBe('NOT_FOUND');

    const tenant = await seedTenant(org.id, property.id, 'R1');
    asTenant(org.id, tenant.profileId);
    expect((await updateAmenityRules(null, form({ id: amenityId, fee: '1' }))).error?.code).toBe('UNAUTHORIZED');

    auth.ctx = adminCtx;
    const [unchanged] = await db.select().from(schema.amenities).where(eq(schema.amenities.id, amenityId));
    expect(unchanged.fee).toBe('50.00');
  });

  it('confirming a booking charges fee + deposit to the tenant account, atomically linked', async () => {
    const { org, property, amenityId } = await seedPricedSpace();
    const tenant = await seedTenant(org.id, property.id, 'P1');
    asTenant(org.id, tenant.profileId);

    const booked = await book(amenityId, '10:00');
    expect(booked.error).toBeUndefined();
    const row = await bookingRow(booked.data!.bookingId);
    const [charge] = await chargesOf(tenant.contractId);
    expect(row).toMatchObject({ chargeId: charge.id, unitId: tenant.unitId, status: 'confirmed' });
    expect(charge).toMatchObject({
      orgId: org.id, tenantId: tenant.tenantId, amount: '200.50', dueDate: FUTURE, kind: null,
      period: `${currentMonth(new Date())}-01`,
    });
    expect(charge.description).toContain('SUM');

    expect((await book(amenityId, '10:00')).error?.code).toBe('CONFLICT');
    expect(await chargesOf(tenant.contractId)).toHaveLength(1);
  });

  it('does not charge free spaces nor bookings made by management without a tenant', async () => {
    const { org, property, amenityId } = await seedPricedSpace({ fee: '0', deposit: '0' });
    const tenant = await seedTenant(org.id, property.id, 'F1');
    asTenant(org.id, tenant.profileId);
    const booked = await book(amenityId, '10:00');
    expect(booked.error).toBeUndefined();
    expect((await bookingRow(booked.data!.bookingId)).chargeId).toBeNull();
    expect(await chargesOf(tenant.contractId)).toHaveLength(0);

    const priced = await seedPricedSpace();
    const adminBooking = await book(priced.amenityId, '10:00');
    expect(adminBooking.error).toBeUndefined();
    expect((await bookingRow(adminBooking.data!.bookingId)).chargeId).toBeNull();
  });

  it('admins booking for a tenant charge that tenant contract', async () => {
    const { org, property, amenityId } = await seedPricedSpace();
    const tenant = await seedTenant(org.id, property.id, 'A1');
    const booked = await book(amenityId, '12:00', { tenant_id: tenant.tenantId });
    expect(booked.error).toBeUndefined();
    expect(await chargesOf(tenant.contractId)).toHaveLength(1);
  });

  it('cancelling inside the window reverts the charge; later cancellations keep it', async () => {
    const { org, property, amenityId } = await seedPricedSpace({ cancel_hours: '720' });
    const tenant = await seedTenant(org.id, property.id, 'W1');
    asTenant(org.id, tenant.profileId);

    const early = await book(amenityId, '10:00');
    const earlyCharge = (await bookingRow(early.data!.bookingId)).chargeId!;
    const cancelledEarly = await cancel(early.data!.bookingId);
    expect(cancelledEarly).toEqual({ data: { chargeReverted: true } });
    expect((await bookingRow(early.data!.bookingId)).status).toBe('cancelled');
    expect(await db.select().from(schema.charges).where(eq(schema.charges.id, earlyCharge))).toHaveLength(0);

    const tomorrow = shiftDate(limaToday(), 1);
    const late = await bookAmenity(null, form({ amenity_id: amenityId, booked_on: tomorrow, start_time: '10:00' }));
    expect(late.error).toBeUndefined();
    const lateCharge = (await bookingRow(late.data!.bookingId)).chargeId!;
    expect(await cancel(late.data!.bookingId)).toEqual({ data: { chargeReverted: false } });
    expect((await bookingRow(late.data!.bookingId)).status).toBe('cancelled');
    expect(await db.select().from(schema.charges).where(eq(schema.charges.id, lateCharge))).toHaveLength(1);
  });

  it('respects closed accounting periods on booking and on reversal', async () => {
    const { org, admin, property, amenityId } = await seedPricedSpace();
    const tenant = await seedTenant(org.id, property.id, 'C1');
    asTenant(org.id, tenant.profileId);
    const booked = await book(amenityId, '10:00');
    expect(booked.error).toBeUndefined();

    await db.insert(schema.periodCloses).values({ orgId: org.id, period: currentMonth(new Date()), closedBy: admin.id });

    expect((await cancel(booked.data!.bookingId)).error?.code).toBe('PERIOD_CLOSED');
    expect((await bookingRow(booked.data!.bookingId)).status).toBe('confirmed');
    expect(await chargesOf(tenant.contractId)).toHaveLength(1);

    expect((await book(amenityId, '12:00')).error?.code).toBe('PERIOD_CLOSED');
    expect(await chargesOf(tenant.contractId)).toHaveLength(1);
    expect(await db.select().from(schema.amenityBookings).where(eq(schema.amenityBookings.amenityId, amenityId))).toHaveLength(1);
  });

  it('caps bookings per unit and calendar month, freeing the slot when one is cancelled', async () => {
    const { org, property, amenityId } = await seedPricedSpace({ monthly_limit: '1' });
    const tenant = await seedTenant(org.id, property.id, 'M1');
    const neighbour = await seedTenant(org.id, property.id, 'M2');
    asTenant(org.id, tenant.profileId);

    const first = await book(amenityId, '10:00');
    expect(first.error).toBeUndefined();
    expect((await book(amenityId, '12:00')).error?.code).toBe('MONTHLY_LIMIT');
    expect((await bookAmenity(null, form({ amenity_id: amenityId, booked_on: '2099-02-01', start_time: '12:00' }))).error).toBeUndefined();

    asTenant(org.id, neighbour.profileId);
    expect((await book(amenityId, '12:00')).error).toBeUndefined();

    asTenant(org.id, tenant.profileId);
    expect((await cancel(first.data!.bookingId)).error).toBeUndefined();
    expect((await book(amenityId, '14:00')).error).toBeUndefined();
  });

  it('blocks a unit with overdue unpaid charges until they are paid', async () => {
    const { org, property, amenityId } = await seedPricedSpace();
    const tenant = await seedTenant(org.id, property.id, 'D1');
    await db.insert(schema.charges).values({
      orgId: org.id, contractId: tenant.contractId, tenantId: tenant.tenantId,
      period: '2026-01-01', amount: '800.00', dueDate: '2026-01-05', kind: 'rent',
    });
    asTenant(org.id, tenant.profileId);
    expect((await book(amenityId, '10:00')).error?.code).toBe('DELINQUENT');
    expect(await db.select().from(schema.amenityBookings).where(eq(schema.amenityBookings.amenityId, amenityId))).toHaveLength(0);

    await db.insert(schema.payments).values({
      orgId: org.id, contractId: tenant.contractId, tenantId: tenant.tenantId,
      amount: '800.00', paidAt: '2026-01-04', status: 'approved',
    });
    expect((await book(amenityId, '10:00')).error).toBeUndefined();
  });

  it('never lets another org or another tenant cancel a booking or revert its charge', async () => {
    const { org, property, amenityId } = await seedPricedSpace();
    const owner = await seedTenant(org.id, property.id, 'X1');
    const neighbour = await seedTenant(org.id, property.id, 'X2');
    asTenant(org.id, owner.profileId);
    const booked = await book(amenityId, '10:00');

    asTenant(org.id, neighbour.profileId);
    expect((await cancel(booked.data!.bookingId)).error?.code).toBe('NOT_FOUND');

    const strangerOrg = await seedOrg(db);
    const strangerAdmin = await seedProfile(db, strangerOrg.id, { email: `admin-${strangerOrg.id}@example.com` });
    auth.ctx = { userId: strangerAdmin.id, orgId: strangerOrg.id, role: 'admin' };
    expect((await cancel(booked.data!.bookingId)).error?.code).toBe('NOT_FOUND');

    expect((await bookingRow(booked.data!.bookingId)).status).toBe('confirmed');
    expect(await chargesOf(owner.contractId)).toHaveLength(1);
  });
});
