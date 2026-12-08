import { aliasedTable, and, desc, eq, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { incidents, maintenanceOrders, profiles, properties, units } from '@/lib/db/schema';
import type { MaintenanceFilter } from '@/lib/schemas/maintenance';
import { averageOneDecimal } from '@/lib/dashboard/indicators';

const DAY_MS = 86_400_000;
const LIST_LIMIT = 200;

const assignee = aliasedTable(profiles, 'assignee');

export function listMaintenanceOrders(orgId: string, filter: MaintenanceFilter = {}) {
  const conditions: SQL[] = [eq(incidents.orgId, orgId)];
  if (filter.status) conditions.push(eq(incidents.status, filter.status));
  if (filter.unitId) conditions.push(eq(incidents.unitId, filter.unitId));
  if (filter.kind === 'preventive') conditions.push(isNotNull(maintenanceOrders.incidentId));
  if (filter.kind === 'corrective') conditions.push(isNull(maintenanceOrders.incidentId));

  return db
    .select({
      id: incidents.id,
      title: incidents.title,
      category: incidents.category,
      priority: incidents.priority,
      status: incidents.status,
      createdAt: incidents.createdAt,
      resolvedAt: incidents.resolvedAt,
      hasPhoto: sql<boolean>`${incidents.photoPath} is not null`,
      unitLabel: units.label,
      propertyName: properties.name,
      assigneeName: assignee.fullName,
      dueOn: maintenanceOrders.dueOn,
    })
    .from(incidents)
    .leftJoin(maintenanceOrders, eq(maintenanceOrders.incidentId, incidents.id))
    .leftJoin(units, eq(units.id, incidents.unitId))
    .leftJoin(properties, eq(properties.id, incidents.propertyId))
    .leftJoin(assignee, eq(assignee.id, incidents.assignedTo))
    .where(and(...conditions))
    .orderBy(desc(incidents.createdAt))
    .limit(LIST_LIMIT);
}

export type MaintenanceOrderRow = Awaited<ReturnType<typeof listMaintenanceOrders>>[number];

export type MaintenanceIndicators = {
  open: number;
  inProgress: number;
  preventiveOverdue: number;
  resolvedLast30: number;
  /** Mean days from creation to resolution over the orders resolved in the last 30 days. */
  avgResolutionDays: number | null;
};

export async function maintenanceIndicators(orgId: string, now: Date): Promise<MaintenanceIndicators> {
  const today = now.toISOString().slice(0, 10);
  const since = new Date(now.getTime() - 30 * DAY_MS);
  const resolvedRecently = sql`${incidents.status} = 'solved' and ${incidents.resolvedAt} >= ${since.getTime()}`;
  const [row] = await db
    .select({
      open: sql<number>`coalesce(sum(case when ${incidents.status} = 'pending' then 1 else 0 end), 0)`,
      inProgress: sql<number>`coalesce(sum(case when ${incidents.status} = 'in_progress' then 1 else 0 end), 0)`,
      preventiveOverdue: sql<number>`coalesce(sum(case when ${incidents.status} <> 'solved' and ${maintenanceOrders.dueOn} < ${today} then 1 else 0 end), 0)`,
      resolvedLast30: sql<number>`coalesce(sum(case when ${resolvedRecently} then 1 else 0 end), 0)`,
      resolutionDaysSum: sql<number>`coalesce(sum(case when ${resolvedRecently} then (${incidents.resolvedAt} - ${incidents.createdAt}) * 1.0 / ${DAY_MS} else 0 end), 0)`,
    })
    .from(incidents)
    .leftJoin(maintenanceOrders, eq(maintenanceOrders.incidentId, incidents.id))
    .where(eq(incidents.orgId, orgId));
  const resolvedLast30 = Number(row?.resolvedLast30 ?? 0);
  return {
    open: Number(row?.open ?? 0),
    inProgress: Number(row?.inProgress ?? 0),
    preventiveOverdue: Number(row?.preventiveOverdue ?? 0),
    resolvedLast30,
    avgResolutionDays: averageOneDecimal(Number(row?.resolutionDaysSum ?? 0), resolvedLast30),
  };
}

export function assigneeOptions(orgId: string) {
  return db
    .select({ id: profiles.id, fullName: profiles.fullName })
    .from(profiles)
    .where(and(eq(profiles.orgId, orgId), eq(profiles.role, 'admin')))
    .limit(200);
}

export function unitLocationOptions(orgId: string) {
  return db
    .select({ id: units.id, label: units.label, propertyId: properties.id, propertyName: properties.name })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(eq(units.orgId, orgId))
    .orderBy(properties.name, units.label)
    .limit(1000);
}
