import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { activityEvents, profiles } from '@/lib/db/schema';
import { FEED_ACTIONS } from './actions';
import { AUDIT_PAGE_SIZE, type ActivityRange, type AuditFilters } from './filters';

const FEED_LIMIT = 100;

function inRange(range: ActivityRange) {
  return [
    range.from ? gte(activityEvents.createdAt, range.from) : undefined,
    range.to ? lt(activityEvents.createdAt, range.to) : undefined,
  ];
}

export async function listActivity(orgId: string, range: ActivityRange = {}) {
  return db
    .select({
      id:        activityEvents.id,
      action:    activityEvents.action,
      summary:   activityEvents.summary,
      createdAt: activityEvents.createdAt,
    })
    .from(activityEvents)
    .where(and(
      eq(activityEvents.orgId, orgId),
      inArray(activityEvents.action, [...FEED_ACTIONS]),
      ...inRange(range),
    ))
    .orderBy(desc(activityEvents.createdAt))
    .limit(FEED_LIMIT);
}

const actorName = sql<string | null>`coalesce(${profiles.fullName}, ${profiles.email})`;

/** One page of the org's audit log, newest first; reads one extra row to know whether a next page exists. */
export async function listAuditLog(orgId: string, filters: AuditFilters) {
  const rows = await db
    .select({
      id:        activityEvents.id,
      action:    activityEvents.action,
      module:    activityEvents.module,
      summary:   activityEvents.summary,
      createdAt: activityEvents.createdAt,
      actorName,
    })
    .from(activityEvents)
    .leftJoin(profiles, eq(profiles.id, activityEvents.actorId))
    .where(and(
      eq(activityEvents.orgId, orgId),
      filters.actorId ? eq(activityEvents.actorId, filters.actorId) : undefined,
      filters.module ? eq(activityEvents.module, filters.module) : undefined,
      ...inRange(filters.range),
    ))
    .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
    .limit(AUDIT_PAGE_SIZE + 1)
    .offset((filters.page - 1) * AUDIT_PAGE_SIZE);

  return { events: rows.slice(0, AUDIT_PAGE_SIZE), hasNext: rows.length > AUDIT_PAGE_SIZE };
}

/** Users who appear in the org's audit log, for the user filter. */
export async function listAuditActors(orgId: string) {
  return db
    .selectDistinct({ id: profiles.id, name: actorName })
    .from(activityEvents)
    .innerJoin(profiles, eq(profiles.id, activityEvents.actorId))
    .where(eq(activityEvents.orgId, orgId))
    .orderBy(actorName);
}
