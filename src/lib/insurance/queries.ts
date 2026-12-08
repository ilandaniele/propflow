import { and, asc, count, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { buildingInsurancePolicies, properties } from '@/lib/db/schema';
import { ALERT_WINDOW_DAYS, addDays } from '@/lib/document-expirations/status';

const policies = buildingInsurancePolicies;
const ownPolicy = (orgId: string, id: string) => and(eq(policies.id, id), eq(policies.orgId, orgId));

export function listPolicies(orgId: string) {
  return db
    .select({
      id: policies.id,
      propertyId: policies.propertyId,
      propertyName: properties.name,
      insurer: policies.insurer,
      coverageType: policies.coverageType,
      coverageDescription: policies.coverageDescription,
      policyNumber: policies.policyNumber,
      startDate: policies.startDate,
      endDate: policies.endDate,
      premiumAmount: policies.premiumAmount,
      currency: policies.currency,
      documentId: policies.documentId,
      archivedAt: policies.archivedAt,
    })
    .from(policies)
    .innerJoin(properties, and(eq(properties.id, policies.propertyId), eq(properties.orgId, orgId)))
    .where(eq(policies.orgId, orgId))
    .orderBy(sql`${policies.archivedAt} is not null`, asc(policies.endDate))
    .limit(200);
}

export type PolicyRow = Awaited<ReturnType<typeof listPolicies>>[number];

export async function insertPolicy(values: typeof policies.$inferInsert): Promise<string> {
  const [row] = await db.insert(policies).values(values).returning({ id: policies.id });
  return row.id;
}

export async function policyBelongsToOrg(orgId: string, id: string): Promise<boolean> {
  const rows = await db.select({ id: policies.id }).from(policies).where(ownPolicy(orgId, id)).limit(1);
  return rows.length > 0;
}

export async function updatePolicy(
  orgId: string,
  id: string,
  values: Partial<typeof policies.$inferInsert>,
): Promise<boolean> {
  const rows = await db.update(policies)
    .set(values)
    .where(ownPolicy(orgId, id))
    .returning({ id: policies.id });
  return rows.length > 0;
}

export function setPolicyArchived(orgId: string, id: string, archived: boolean): Promise<boolean> {
  return updatePolicy(orgId, id, { archivedAt: archived ? new Date() : null });
}

const activeDueBy = (today: string) =>
  and(isNull(policies.archivedAt), lte(policies.endDate, addDays(today, ALERT_WINDOW_DAYS)));

export async function countExpiringPolicies(orgId: string, today: string): Promise<{ expired: number; soon: number }> {
  const [row] = await db
    .select({
      expired: sql<number>`coalesce(sum(case when ${policies.endDate} < ${today} then 1 else 0 end), 0)`,
      due: count(),
    })
    .from(policies)
    .where(and(eq(policies.orgId, orgId), activeDueBy(today)));
  const expired = Number(row?.expired ?? 0);
  return { expired, soon: Number(row?.due ?? 0) - expired };
}

export function listPoliciesDueForNotice(today: string, limit = 500) {
  return db
    .select({
      id: policies.id,
      orgId: policies.orgId,
      insurer: policies.insurer,
      policyNumber: policies.policyNumber,
      endDate: policies.endDate,
      propertyName: properties.name,
    })
    .from(policies)
    .innerJoin(properties, eq(properties.id, policies.propertyId))
    .where(and(
      activeDueBy(today),
      or(isNull(policies.expiryNotifiedFor), ne(policies.expiryNotifiedFor, policies.endDate)),
    ))
    .orderBy(asc(policies.endDate))
    .limit(limit);
}

export async function markPoliciesNoticed(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.update(policies).set({ expiryNotifiedFor: sql`${policies.endDate}` }).where(inArray(policies.id, ids));
}
