import { and, asc, desc, eq, gte, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { authorizedVisitors, contracts, tenants, units, visitorLogs } from '@/lib/db/schema';
import { limaToday } from '@/lib/document-expirations/status';

/**
 * The resident's current unit; `since` is the floor of what they may see of the unit's history: the earliest start of
 * any of their contracts on it (a renewal or transfer starts later), never later than today in Lima.
 */
export async function findTenantActiveUnit(orgId: string, profileId: string) {
  const earliestStart = sql<string>`(select min(c.start_date) from ${contracts} as c where c.tenant_id = ${tenants.id} and c.unit_id = ${contracts.unitId} and c.org_id = ${orgId})`;
  const rows = await db
    .select({ tenantId: tenants.id, unitId: contracts.unitId, propertyId: units.propertyId, since: earliestStart })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.profileId, profileId), eq(tenants.orgId, orgId)))
    .orderBy(asc(tenants.createdAt), asc(tenants.id), desc(contracts.startDate), asc(contracts.id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const today = limaToday();
  return { ...row, since: row.since < today ? row.since : today };
}

export async function unitBelongsToOrg(orgId: string, unitId: string) {
  const rows = await db.select({ id: units.id }).from(units)
    .where(and(eq(units.id, unitId), eq(units.orgId, orgId))).limit(1);
  return rows.length > 0;
}

/** Start of a contract day in Lima as the instant from which rows count as the current occupant's. */
export const sinceInstant = (since: string) => new Date(`${since}T00:00:00-05:00`);

/** A resident sees the unit's logs from their contract start on, plus any visit they hosted. */
export interface ResidentVisitorScope {
  since: string;
  tenantId: string;
  profileId: string;
}

export async function listVisitorLogs(
  orgId: string,
  filter: { unitId?: string; passphrase?: string; resident?: ResidentVisitorScope } = {},
) {
  return db
    .select({
      id:          visitorLogs.id,
      visitorName: visitorLogs.visitorName,
      visitDate:   visitorLogs.visitDate,
      entryTime:   visitorLogs.entryTime,
      exitTime:    visitorLogs.exitTime,
      purpose:     visitorLogs.purpose,
      passphrase:  visitorLogs.passphrase,
      unitLabel:   units.label,
    })
    .from(visitorLogs)
    .leftJoin(units, eq(units.id, visitorLogs.unitId))
    .where(and(
      eq(visitorLogs.orgId, orgId),
      filter.unitId ? eq(visitorLogs.unitId, filter.unitId) : undefined,
      filter.passphrase ? eq(visitorLogs.passphrase, filter.passphrase) : undefined,
      filter.resident
        ? or(gte(visitorLogs.createdAt, sinceInstant(filter.resident.since)), eq(visitorLogs.hostTenantId, filter.resident.tenantId))
        : undefined,
    ))
    .orderBy(desc(visitorLogs.visitDate), desc(visitorLogs.createdAt))
    .limit(50);
}

export async function listAuthorizedVisitors(orgId: string, unitId?: string, resident?: ResidentVisitorScope) {
  return db
    .select({
      id:             authorizedVisitors.id,
      fullName:       authorizedVisitors.fullName,
      documentNumber: authorizedVisitors.documentNumber,
      relationship:   authorizedVisitors.relationship,
      unitLabel:      units.label,
    })
    .from(authorizedVisitors)
    .innerJoin(units, eq(units.id, authorizedVisitors.unitId))
    .where(and(
      eq(authorizedVisitors.orgId, orgId),
      unitId ? eq(authorizedVisitors.unitId, unitId) : undefined,
      resident
        ? or(gte(authorizedVisitors.createdAt, sinceInstant(resident.since)), eq(authorizedVisitors.createdBy, resident.profileId))
        : undefined,
    ))
    .orderBy(units.label, authorizedVisitors.fullName)
    .limit(200);
}

export async function insertAuthorizedVisitor(values: typeof authorizedVisitors.$inferInsert) {
  await db.insert(authorizedVisitors).values(values);
}

export async function deleteAuthorizedVisitor(orgId: string, id: string, unitId?: string) {
  const rows = await db
    .delete(authorizedVisitors)
    .where(and(
      eq(authorizedVisitors.id, id),
      eq(authorizedVisitors.orgId, orgId),
      unitId ? eq(authorizedVisitors.unitId, unitId) : undefined,
    ))
    .returning({ id: authorizedVisitors.id });
  return rows.length > 0;
}
