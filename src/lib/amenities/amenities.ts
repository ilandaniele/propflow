import { and, asc, eq, gte, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { isConstraintError, isUniqueViolation } from '@/lib/db/errors';
import { amenities, amenityBookings, charges, contracts, properties, tenants, units } from '@/lib/db/schema';
import { currentMonth } from '@/lib/finance/month';
import { findClosedPeriod } from '@/lib/period-close/queries';
import type { AmenityInput, AmenityRulesInput, BookAmenityInput } from '@/lib/schemas/amenity';
import { bookingChargeAmount, bookingRuleViolation, canRevertCharge } from './booking-rules';
import { daySlots, findSlot } from './slot-math';
import { unitStanding } from './unit-standing';

export type CreateAmenityResult = { status: 'not_found' } | { status: 'duplicate' } | { status: 'done'; amenityId: string };
export type BookAmenityResult =
  | { status: 'not_found' }
  | { status: 'inactive' }
  | { status: 'invalid_slot' }
  | { status: 'past' }
  | { status: 'over_capacity'; capacity: number }
  | { status: 'taken' }
  | { status: 'delinquent' }
  | { status: 'monthly_limit' }
  | { status: 'period_closed'; period: string }
  | { status: 'done'; bookingId: string };
export type CancelBookingResult =
  | { status: 'not_found' }
  | { status: 'invoiced' }
  | { status: 'period_closed'; period: string }
  | { status: 'done'; chargeReverted: boolean };

export type TenantScope = { tenantId: string; propertyId: string; contractId: string; unitId: string };

const toMoney = (value: number) => value.toFixed(2);

function bookingRuleColumns(input: AmenityRulesInput | AmenityInput) {
  return {
    fee: toMoney(input.fee),
    deposit: toMoney(input.deposit),
    cancelHours: input.cancel_hours,
    monthlyLimit: input.monthly_limit ?? null,
  };
}

export async function createAmenity(orgId: string, input: AmenityInput): Promise<CreateAmenityResult> {
  const [property] = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.id, input.property_id), eq(properties.orgId, orgId)))
    .limit(1);
  if (!property) return { status: 'not_found' };

  const now = new Date();
  try {
    const [row] = await db.insert(amenities).values({
      orgId,
      propertyId: input.property_id,
      name: input.name,
      openTime: input.open_time,
      closeTime: input.close_time,
      slotMinutes: input.slot_minutes,
      capacity: input.capacity ?? null,
      ...bookingRuleColumns(input),
      createdAt: now,
      updatedAt: now,
    }).returning({ id: amenities.id });
    return { status: 'done', amenityId: row.id };
  } catch (error) {
    if (isUniqueViolation(error)) return { status: 'duplicate' };
    throw error;
  }
}

export async function setAmenityActive(orgId: string, amenityId: string, active: boolean): Promise<boolean> {
  const rows = await db
    .update(amenities)
    .set({ active, updatedAt: new Date() })
    .where(and(eq(amenities.id, amenityId), eq(amenities.orgId, orgId)))
    .returning({ id: amenities.id });
  return rows.length > 0;
}

export async function updateAmenityRules(orgId: string, input: AmenityRulesInput): Promise<boolean> {
  const rows = await db
    .update(amenities)
    .set({ ...bookingRuleColumns(input), updatedAt: new Date() })
    .where(and(eq(amenities.id, input.id), eq(amenities.orgId, orgId)))
    .returning({ id: amenities.id });
  return rows.length > 0;
}

const pricingColumns = {
  fee: amenities.fee,
  deposit: amenities.deposit,
  cancelHours: amenities.cancelHours,
  monthlyLimit: amenities.monthlyLimit,
};

export function listAmenities(orgId: string, propertyId?: string) {
  const scope = propertyId
    ? and(eq(amenities.orgId, orgId), eq(amenities.propertyId, propertyId), eq(amenities.active, true))
    : eq(amenities.orgId, orgId);
  return db
    .select({
      id: amenities.id,
      name: amenities.name,
      propertyName: properties.name,
      openTime: amenities.openTime,
      closeTime: amenities.closeTime,
      slotMinutes: amenities.slotMinutes,
      capacity: amenities.capacity,
      ...pricingColumns,
      active: amenities.active,
    })
    .from(amenities)
    .innerJoin(properties, eq(properties.id, amenities.propertyId))
    .where(scope)
    .orderBy(asc(properties.name), asc(amenities.name))
    .limit(200);
}

export function bookingsForDay(orgId: string, amenityId: string, bookedOn: string) {
  return db
    .select({
      id: amenityBookings.id,
      startTime: amenityBookings.startTime,
      tenantId: amenityBookings.tenantId,
      tenantName: tenants.fullName,
      guestCount: amenityBookings.guestCount,
      comment: amenityBookings.comment,
    })
    .from(amenityBookings)
    .leftJoin(tenants, eq(tenants.id, amenityBookings.tenantId))
    .where(and(
      eq(amenityBookings.orgId, orgId),
      eq(amenityBookings.amenityId, amenityId),
      eq(amenityBookings.bookedOn, bookedOn),
      eq(amenityBookings.status, 'confirmed'),
    ));
}

export function upcomingTenantBookings(orgId: string, tenantId: string, today: string) {
  return db
    .select({
      id: amenityBookings.id,
      amenityName: amenities.name,
      bookedOn: amenityBookings.bookedOn,
      startTime: amenityBookings.startTime,
      endTime: amenityBookings.endTime,
      guestCount: amenityBookings.guestCount,
      comment: amenityBookings.comment,
    })
    .from(amenityBookings)
    .innerJoin(amenities, eq(amenities.id, amenityBookings.amenityId))
    .where(and(
      eq(amenityBookings.orgId, orgId),
      eq(amenityBookings.tenantId, tenantId),
      eq(amenityBookings.status, 'confirmed'),
      gte(amenityBookings.bookedOn, today),
    ))
    .orderBy(asc(amenityBookings.bookedOn), asc(amenityBookings.startTime))
    .limit(50);
}

async function activeContractScope(orgId: string, match: SQL | undefined): Promise<TenantScope | null> {
  const [row] = await db
    .select({ tenantId: tenants.id, propertyId: units.propertyId, contractId: contracts.id, unitId: units.id })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.orgId, orgId), match))
    .limit(1);
  return row ?? null;
}

export function tenantScope(orgId: string, profileId: string): Promise<TenantScope | null> {
  return activeContractScope(orgId, eq(tenants.profileId, profileId));
}

function tenantScopeInProperty(orgId: string, tenantId: string, propertyId: string): Promise<TenantScope | null> {
  return activeContractScope(orgId, and(eq(tenants.id, tenantId), eq(units.propertyId, propertyId)));
}

export async function bookAmenity(
  orgId: string,
  createdBy: string,
  input: BookAmenityInput,
  today: string,
  callerScope?: TenantScope,
): Promise<BookAmenityResult> {
  const [amenity] = await db
    .select({
      name: amenities.name,
      propertyId: amenities.propertyId,
      active: amenities.active,
      openTime: amenities.openTime,
      closeTime: amenities.closeTime,
      slotMinutes: amenities.slotMinutes,
      capacity: amenities.capacity,
      fee: amenities.fee,
      deposit: amenities.deposit,
      monthlyLimit: amenities.monthlyLimit,
    })
    .from(amenities)
    .where(and(eq(amenities.id, input.amenity_id), eq(amenities.orgId, orgId)))
    .limit(1);
  if (!amenity || (callerScope && amenity.propertyId !== callerScope.propertyId)) return { status: 'not_found' };
  if (!amenity.active) return { status: 'inactive' };
  if (amenity.capacity !== null && input.guest_count !== undefined && input.guest_count > amenity.capacity) {
    return { status: 'over_capacity', capacity: amenity.capacity };
  }

  const slot = findSlot(daySlots(amenity.openTime, amenity.closeTime, amenity.slotMinutes), input.start_time);
  if (!slot) return { status: 'invalid_slot' };
  if (input.booked_on < today) return { status: 'past' };

  const scope = callerScope
    ?? (input.tenant_id ? await tenantScopeInProperty(orgId, input.tenant_id, amenity.propertyId) : null);
  if (input.tenant_id && !scope) return { status: 'not_found' };

  if (scope) {
    const standing = await unitStanding(orgId, scope, input.booked_on, today);
    const violation = bookingRuleViolation({ monthlyLimit: amenity.monthlyLimit, ...standing });
    if (violation) return { status: violation };
  }

  const now = new Date();
  const amount = scope ? bookingChargeAmount(amenity.fee, amenity.deposit) : null;
  const chargePeriod = `${currentMonth(now)}-01`;
  if (amount) {
    const closed = await findClosedPeriod(orgId, [chargePeriod]);
    if (closed) return { status: 'period_closed', period: closed };
  }

  const chargeId = amount ? crypto.randomUUID() : null;
  const insertBooking = db.insert(amenityBookings).values({
    orgId,
    amenityId: input.amenity_id,
    tenantId: scope?.tenantId ?? null,
    unitId: scope?.unitId ?? null,
    chargeId,
    bookedOn: input.booked_on,
    startTime: slot.start,
    endTime: slot.end,
    guestCount: input.guest_count ?? null,
    comment: input.comment ?? null,
    createdBy,
    createdAt: now,
    updatedAt: now,
  }).returning({ id: amenityBookings.id });

  try {
    if (!scope || !amount || !chargeId) {
      const [row] = await insertBooking;
      return { status: 'done', bookingId: row.id };
    }
    const insertCharge = db.insert(charges).values({
      id: chargeId,
      orgId,
      contractId: scope.contractId,
      tenantId: scope.tenantId,
      period: chargePeriod,
      description: `Reserva ${amenity.name} ${input.booked_on} ${slot.start}`,
      amount,
      dueDate: input.booked_on,
      createdAt: now,
      updatedAt: now,
    });
    const [, [row]] = await db.batch([insertCharge, insertBooking]);
    return { status: 'done', bookingId: row.id };
  } catch (error) {
    if (isUniqueViolation(error)) return { status: 'taken' };
    throw error;
  }
}

export async function cancelAmenityBooking(
  orgId: string,
  bookingId: string,
  tenantId: string | undefined,
  now: Date,
): Promise<CancelBookingResult> {
  const [booking] = await db
    .select({
      bookedOn: amenityBookings.bookedOn,
      startTime: amenityBookings.startTime,
      cancelHours: amenities.cancelHours,
      chargeId: charges.id,
      chargePeriod: charges.period,
    })
    .from(amenityBookings)
    .innerJoin(amenities, eq(amenities.id, amenityBookings.amenityId))
    .leftJoin(charges, and(eq(charges.id, amenityBookings.chargeId), eq(charges.orgId, orgId)))
    .where(and(
      eq(amenityBookings.id, bookingId),
      eq(amenityBookings.orgId, orgId),
      eq(amenityBookings.status, 'confirmed'),
      tenantId ? eq(amenityBookings.tenantId, tenantId) : undefined,
    ))
    .limit(1);
  if (!booking) return { status: 'not_found' };

  const cancelBooking = db
    .update(amenityBookings)
    .set({ status: 'cancelled', updatedAt: now })
    .where(and(eq(amenityBookings.id, bookingId), eq(amenityBookings.orgId, orgId), eq(amenityBookings.status, 'confirmed')))
    .returning({ id: amenityBookings.id });

  const revert = booking.chargeId !== null && canRevertCharge(booking.bookedOn, booking.startTime, booking.cancelHours, now);
  if (!revert || !booking.chargeId) {
    const rows = await cancelBooking;
    return rows.length > 0 ? { status: 'done', chargeReverted: false } : { status: 'not_found' };
  }

  const closed = await findClosedPeriod(orgId, [booking.chargePeriod]);
  if (closed) return { status: 'period_closed', period: closed };

  try {
    const [rows] = await db.batch([
      cancelBooking,
      db.delete(charges).where(and(eq(charges.id, booking.chargeId), eq(charges.orgId, orgId))),
    ]);
    return rows.length > 0 ? { status: 'done', chargeReverted: true } : { status: 'not_found' };
  } catch (error) {
    if (isConstraintError(error, 'FOREIGN KEY constraint failed')) return { status: 'invoiced' };
    throw error;
  }
}

export function orgPropertyOptions(orgId: string) {
  return db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(eq(properties.orgId, orgId))
    .orderBy(asc(properties.name))
    .limit(500);
}

export function propertyTenantOptions(orgId: string, propertyId: string) {
  return db
    .selectDistinct({ id: tenants.id, name: tenants.fullName })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.orgId, orgId), eq(units.propertyId, propertyId)))
    .orderBy(asc(tenants.fullName))
    .limit(500);
}

export async function getAmenity(orgId: string, amenityId: string) {
  const [row] = await db
    .select({
      id: amenities.id,
      name: amenities.name,
      propertyId: amenities.propertyId,
      propertyName: properties.name,
      openTime: amenities.openTime,
      closeTime: amenities.closeTime,
      slotMinutes: amenities.slotMinutes,
      capacity: amenities.capacity,
      ...pricingColumns,
      active: amenities.active,
    })
    .from(amenities)
    .innerJoin(properties, eq(properties.id, amenities.propertyId))
    .where(and(eq(amenities.id, amenityId), eq(amenities.orgId, orgId)))
    .limit(1);
  return row ?? null;
}
