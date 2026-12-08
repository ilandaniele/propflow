import { and, asc, desc, eq, gte, isNull, ne, notExists, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/lib/db';
import { charges, contracts, einvoices, properties, tenants, unitTransfers, units } from '@/lib/db/schema';

export async function findActiveContract(orgId: string, unitId: string) {
  const [row] = await db
    .select({
      id: contracts.id,
      tenantId: contracts.tenantId,
      startDate: contracts.startDate,
      endDate: contracts.endDate,
      monthlyRent: contracts.monthlyRent,
      contractType: contracts.contractType,
    })
    .from(contracts)
    .where(and(eq(contracts.orgId, orgId), eq(contracts.unitId, unitId), eq(contracts.status, 'active'), isNull(contracts.actualExitDate)))
    .orderBy(desc(contracts.startDate))
    .limit(1);
  return row;
}

export type ActiveContract = NonNullable<Awaited<ReturnType<typeof findActiveContract>>>;

/** Charges of the contract from `firstPeriod` on, except late fees and e-invoiced charges, which stay as issued. */
export async function loadTransferableCharges(orgId: string, contractId: string, firstPeriod: string) {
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
    .where(and(
      eq(charges.orgId, orgId),
      eq(charges.contractId, contractId),
      gte(charges.period, firstPeriod),
      or(isNull(charges.kind), ne(charges.kind, 'late_fee')),
      notExists(db.select({ id: einvoices.id }).from(einvoices).where(eq(einvoices.chargeId, charges.id))),
    ))
    .limit(500);
}

export type TransferChargeRow = Awaited<ReturnType<typeof loadTransferableCharges>>[number];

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

export async function setTenantDeveloperFlag(orgId: string, tenantId: string, isDeveloper: boolean): Promise<boolean> {
  const rows = await db.update(tenants)
    .set({ isDeveloper, updatedAt: new Date() })
    .where(and(eq(tenants.id, tenantId), eq(tenants.orgId, orgId)))
    .returning({ id: tenants.id });
  return rows.length > 0;
}
