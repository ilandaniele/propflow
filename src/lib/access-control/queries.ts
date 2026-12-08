import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { accessEntries, contracts, tenants, units } from '@/lib/db/schema';

const contractColumns = {
  contractId: contracts.id,
  tenantId:   contracts.tenantId,
  unitId:     contracts.unitId,
  status:     contracts.status,
  startDate:  contracts.startDate,
  endDate:    contracts.endDate,
  tenantName: tenants.fullName,
  unitLabel:  units.label,
};

export type AccessContract = {
  contractId: string;
  tenantId: string;
  unitId: string;
  status: string;
  startDate: string;
  endDate: string | null;
  tenantName: string;
  unitLabel: string;
};

export async function findResidentContract(orgId: string, profileId: string): Promise<AccessContract | null> {
  const rows = await db
    .select(contractColumns)
    .from(contracts)
    .innerJoin(tenants, eq(tenants.id, contracts.tenantId))
    .innerJoin(units, eq(units.id, contracts.unitId))
    .where(and(eq(contracts.orgId, orgId), eq(contracts.status, 'active'), eq(tenants.profileId, profileId), eq(tenants.orgId, orgId)))
    .orderBy(desc(contracts.startDate))
    .limit(1);
  return rows[0] ?? null;
}

export async function findContractForAccess(orgId: string, contractId: string): Promise<AccessContract | null> {
  const rows = await db
    .select(contractColumns)
    .from(contracts)
    .innerJoin(tenants, eq(tenants.id, contracts.tenantId))
    .innerJoin(units, eq(units.id, contracts.unitId))
    .where(and(eq(contracts.id, contractId), eq(contracts.orgId, orgId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function insertAccessEntry(values: typeof accessEntries.$inferInsert) {
  await db.insert(accessEntries).values(values);
}

export async function listAccessEntries(orgId: string, filter: { contractId?: string } = {}) {
  return db
    .select({
      id:         accessEntries.id,
      result:     accessEntries.result,
      reason:     accessEntries.reason,
      createdAt:  accessEntries.createdAt,
      tenantName: tenants.fullName,
      unitLabel:  units.label,
    })
    .from(accessEntries)
    .leftJoin(tenants, eq(tenants.id, accessEntries.tenantId))
    .leftJoin(units, eq(units.id, accessEntries.unitId))
    .where(and(
      eq(accessEntries.orgId, orgId),
      filter.contractId ? eq(accessEntries.contractId, filter.contractId) : undefined,
    ))
    .orderBy(desc(accessEntries.createdAt))
    .limit(50);
}
