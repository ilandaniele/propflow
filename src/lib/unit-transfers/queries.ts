import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, notExists, or, sql, sum } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/lib/db';
import { amenityBookings, charges, contracts, einvoices, paymentIntents, payments, properties, sanctions, tenants, unitTransfers, units } from '@/lib/db/schema';

export const MAX_TRANSFER_CHARGES = 500;
export const MAX_SETTLEMENT_CHARGES = 5000;

/** Active contracts of the unit with their holder; `contractId` narrows to one. */
export async function listActiveContractHolders(orgId: string, unitId: string, contractId?: string) {
  return db
    .select({
      id: contracts.id,
      tenantId: contracts.tenantId,
      tenantName: tenants.fullName,
      isDeveloper: tenants.isDeveloper,
      startDate: contracts.startDate,
      endDate: contracts.endDate,
      monthlyRent: contracts.monthlyRent,
      contractType: contracts.contractType,
      deposit: contracts.deposit,
      durationMonths: contracts.durationMonths,
    })
    .from(contracts)
    .innerJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.orgId, contracts.orgId)))
    .where(and(
      eq(contracts.orgId, orgId),
      eq(contracts.unitId, unitId),
      eq(contracts.status, 'active'),
      isNull(contracts.actualExitDate),
      contractId ? eq(contracts.id, contractId) : undefined,
    ))
    .orderBy(desc(contracts.startDate))
    .limit(2);
}

export type ActiveContract = Awaited<ReturnType<typeof listActiveContractHolders>>[number];

export async function findTenantInOrg(orgId: string, tenantId: string) {
  const [row] = await db
    .select({ id: tenants.id, fullName: tenants.fullName })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), eq(tenants.orgId, orgId)))
    .limit(1);
  return row;
}

/** What a charge must be to change hands: recurring (rent, common charge, fund billing) and never a late fee. */
const recurringCharge = or(eq(charges.kind, 'rent'), isNotNull(charges.commonChargeId), isNotNull(charges.fundBillingId));

/** Charges other records point at (sanctions, amenity bookings) or that were invoiced stay where they were issued. */
const isolatedCharge = (chargeId: typeof charges.id) => and(
  notExists(db.select({ id: einvoices.id }).from(einvoices).where(eq(einvoices.chargeId, chargeId))),
  notExists(db.select({ id: sanctions.id }).from(sanctions).where(eq(sanctions.linkedChargeId, chargeId))),
  notExists(db.select({ id: amenityBookings.id }).from(amenityBookings).where(eq(amenityBookings.chargeId, chargeId))),
);

const liveIntent = (chargeId: typeof charges.id) => db
  .select({ id: paymentIntents.id })
  .from(paymentIntents)
  .where(and(eq(paymentIntents.chargeId, chargeId), inArray(paymentIntents.status, ['pending', 'paid'])));

/** Month ('YYYY-MM') a charge belongs to: its period, or its due date when it has none. */
const chargeMonthSql = sql<string>`substr(coalesce(${charges.period}, ${charges.dueDate}), 1, 7)`;

/** Charges of `contractId` from `deliveryMonth` on that a transfer may split or move. */
export function transferableChargeFilter(orgId: string, contractId: string, deliveryMonth: string) {
  return and(
    eq(charges.orgId, orgId),
    eq(charges.contractId, contractId),
    isNull(charges.lateFeeSourceChargeId),
    or(isNull(charges.kind), ne(charges.kind, 'late_fee')),
    recurringCharge,
    sql`${chargeMonthSql} >= ${deliveryMonth}`,
    isolatedCharge(charges.id),
  )!;
}

/** `transferableChargeFilter` minus charges a payment link is open or settled on: what the batch may still touch. */
export function batchChargeFilter(orgId: string, contractId: string, deliveryMonth: string) {
  return and(transferableChargeFilter(orgId, contractId, deliveryMonth), notExists(liveIntent(charges.id)))!;
}

/**
 * Charges the transfer would touch, oldest period first. Late fees stay with the previous holder, as do
 * invoiced charges and those tied to sanctions or amenity bookings. Fetches one row past the limit so
 * the caller can refuse a contract with too many instead of silently transferring part of it.
 */
export async function loadTransferableCharges(orgId: string, contractId: string, deliveryMonth: string) {
  return db
    .select({
      id: charges.id,
      period: charges.period,
      amount: charges.amount,
      description: charges.description,
      dueDate: charges.dueDate,
      kind: charges.kind,
      commonChargeId: charges.commonChargeId,
      fundBillingId: charges.fundBillingId,
    })
    .from(charges)
    .where(transferableChargeFilter(orgId, contractId, deliveryMonth))
    .orderBy(asc(charges.period), asc(charges.dueDate), asc(charges.id))
    .limit(MAX_TRANSFER_CHARGES + 1);
}

export type TransferChargeRow = Awaited<ReturnType<typeof loadTransferableCharges>>[number];

/** Ids among `chargeIds` that still have a pending or paid online payment link. */
export async function chargeIdsWithLiveIntent(orgId: string, contractId: string, chargeIds: ReadonlySet<string>) {
  if (chargeIds.size === 0) return [];
  const rows = await db
    .select({ chargeId: paymentIntents.chargeId })
    .from(paymentIntents)
    .innerJoin(charges, eq(charges.id, paymentIntents.chargeId))
    .where(and(
      eq(charges.orgId, orgId),
      eq(charges.contractId, contractId),
      inArray(paymentIntents.status, ['pending', 'paid']),
    ))
    .limit(MAX_TRANSFER_CHARGES * 4);
  return [...new Set(rows.map((row) => row.chargeId))].filter((id) => chargeIds.has(id));
}

/** Everything the contract is owed and what approved payments cover, for the oldest-first settlement check. */
export async function loadSettlementInputs(orgId: string, contractId: string) {
  const [chargeRows, [paid]] = await Promise.all([
    db
      .select({ id: charges.id, amount: charges.amount, dueDate: charges.dueDate })
      .from(charges)
      .where(and(eq(charges.orgId, orgId), eq(charges.contractId, contractId)))
      .orderBy(asc(charges.dueDate), asc(charges.id))
      .limit(MAX_SETTLEMENT_CHARGES + 1),
    db
      .select({ total: sum(payments.amount), count: count() })
      .from(payments)
      .where(and(eq(payments.orgId, orgId), eq(payments.contractId, contractId), eq(payments.status, 'approved'))),
  ]);
  return { charges: chargeRows, approvedTotal: Number(paid?.total ?? 0), approvedCount: paid?.count ?? 0 };
}

const fromTenant = alias(tenants, 'from_tenant');
const toTenant = alias(tenants, 'to_tenant');

export async function listUnitTransfers(orgId: string, unitId: string) {
  return db
    .select({ id: unitTransfers.id, deliveryDate: unitTransfers.deliveryDate, fromName: fromTenant.fullName, toName: toTenant.fullName })
    .from(unitTransfers)
    .innerJoin(fromTenant, eq(fromTenant.id, unitTransfers.fromTenantId))
    .innerJoin(toTenant, eq(toTenant.id, unitTransfers.toTenantId))
    .where(and(eq(unitTransfers.orgId, orgId), eq(unitTransfers.unitId, unitId)))
    .orderBy(desc(unitTransfers.deliveryDate))
    .limit(50);
}

export async function listPendingDeliveries(orgId: string) {
  return db
    .select({
      unitId: units.id,
      unitLabel: units.label,
      propertyName: properties.name,
      developerId: tenants.id,
      developerName: tenants.fullName,
      since: contracts.startDate,
    })
    .from(contracts)
    .innerJoin(tenants, and(eq(tenants.id, contracts.tenantId), eq(tenants.isDeveloper, true)))
    .innerJoin(units, eq(units.id, contracts.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(and(eq(contracts.orgId, orgId), eq(contracts.status, 'active'), isNull(contracts.actualExitDate)))
    .orderBy(asc(tenants.fullName), asc(properties.name), asc(units.label))
    .limit(500);
}

export async function listDeliveredUnits(orgId: string) {
  return db
    .select({
      id: unitTransfers.id,
      unitId: units.id,
      unitLabel: units.label,
      propertyName: properties.name,
      developerId: fromTenant.id,
      developerName: fromTenant.fullName,
      ownerName: toTenant.fullName,
      deliveryDate: unitTransfers.deliveryDate,
    })
    .from(unitTransfers)
    .innerJoin(fromTenant, and(eq(fromTenant.id, unitTransfers.fromTenantId), eq(fromTenant.isDeveloper, true)))
    .innerJoin(toTenant, eq(toTenant.id, unitTransfers.toTenantId))
    .innerJoin(units, eq(units.id, unitTransfers.unitId))
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(eq(unitTransfers.orgId, orgId))
    .orderBy(asc(fromTenant.fullName), desc(unitTransfers.deliveryDate))
    .limit(500);
}

export async function listTenantsWithDeveloperFlag(orgId: string) {
  return db
    .select({ id: tenants.id, fullName: tenants.fullName, isDeveloper: tenants.isDeveloper })
    .from(tenants)
    .where(eq(tenants.orgId, orgId))
    .orderBy(desc(tenants.isDeveloper), asc(tenants.fullName))
    .limit(500);
}

/** Name of the tenant whose flag was saved, or null when it is not in the org. */
export async function setTenantDeveloperFlag(orgId: string, tenantId: string, isDeveloper: boolean): Promise<string | null> {
  const rows = await db.update(tenants)
    .set({ isDeveloper, updatedAt: new Date() })
    .where(and(eq(tenants.id, tenantId), eq(tenants.orgId, orgId)))
    .returning({ fullName: tenants.fullName });
  return rows[0]?.fullName ?? null;
}
