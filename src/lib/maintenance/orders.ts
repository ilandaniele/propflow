import { randomUUID } from 'crypto';
import { and, eq, gte, max, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  assetTaskLogs, assetTasks, assets, incidentStatusEvents, incidents, maintenanceOrders, notificationInbox, profiles, properties, tenants, units,
} from '@/lib/db/schema';
import { isUniqueViolation } from '@/lib/db/errors';
import { buildStatusNotification } from '@/lib/incidents/status-notification';
import { ordersToGenerate } from '@/lib/maintenance/preventive';
import { canTransition, transitionPatch, type MaintenanceStatus } from '@/lib/maintenance/status';
import type { CreateMaintenanceRequestInput, MaintenanceLocation } from '@/lib/schemas/maintenance';

const INCIDENT_CATEGORY_BY_ASSET: Record<string, string> = {
  electrical: 'electrical',
  plumbing: 'plumbing',
  structure: 'structural',
  pump: 'malfunction',
  elevator: 'malfunction',
  hvac: 'malfunction',
};

export type CreateRequestResult = { status: 'not_found' } | { status: 'done'; incidentId: string };
export type SetStatusResult = { status: 'not_found' } | { status: 'invalid_transition' } | { status: 'done' };

async function resolveLocation(orgId: string, location: MaintenanceLocation) {
  if (location.kind === 'unit') {
    const [unit] = await db.select({ propertyId: units.propertyId }).from(units)
      .where(and(eq(units.id, location.id), eq(units.orgId, orgId))).limit(1);
    return unit ? { unitId: location.id, propertyId: unit.propertyId } : null;
  }
  const [property] = await db.select({ id: properties.id }).from(properties)
    .where(and(eq(properties.id, location.id), eq(properties.orgId, orgId))).limit(1);
  return property ? { unitId: null, propertyId: property.id } : null;
}

async function isOrgAdmin(orgId: string, profileId: string) {
  const [row] = await db.select({ id: profiles.id }).from(profiles)
    .where(and(eq(profiles.id, profileId), eq(profiles.orgId, orgId), eq(profiles.role, 'admin'))).limit(1);
  return Boolean(row);
}

/** Corrective request for a unit or a property's common areas. Location and assignee must belong to the org. */
export async function createMaintenanceRequest(orgId: string, createdBy: string, input: CreateMaintenanceRequestInput): Promise<CreateRequestResult> {
  const [place, assigneeOk] = await Promise.all([
    resolveLocation(orgId, input.location),
    input.assigned_to ? isOrgAdmin(orgId, input.assigned_to) : Promise.resolve(true),
  ]);
  if (!place || !assigneeOk) return { status: 'not_found' };

  const [row] = await db.insert(incidents).values({
    orgId,
    createdBy,
    ...place,
    assignedTo: input.assigned_to ?? null,
    category: input.category,
    title: input.title,
    description: input.description,
    priority: input.priority,
    status: 'pending',
  }).returning({ id: incidents.id });
  return { status: 'done', incidentId: row.id };
}

/** Logs the plan task as done when a preventive order is resolved, unless that due date is already covered. */
export async function recordPreventiveCompletion(orgId: string, incidentId: string, createdBy: string, today: string) {
  const [order] = await db
    .select({ taskId: maintenanceOrders.taskId, dueOn: maintenanceOrders.dueOn, lastDoneOn: max(assetTaskLogs.doneOn) })
    .from(maintenanceOrders)
    .leftJoin(assetTaskLogs, and(eq(assetTaskLogs.taskId, maintenanceOrders.taskId), gte(assetTaskLogs.doneOn, maintenanceOrders.dueOn)))
    .where(and(eq(maintenanceOrders.incidentId, incidentId), eq(maintenanceOrders.orgId, orgId)))
    .groupBy(maintenanceOrders.incidentId);
  if (!order || order.lastDoneOn) return;
  await db.insert(assetTaskLogs).values({ orgId, taskId: order.taskId, doneOn: today, createdBy });
}

export async function setOrderStatus(
  orgId: string, changedBy: string, incidentId: string, to: MaintenanceStatus, now: Date,
): Promise<SetStatusResult> {
  const [existing] = await db
    .select({ status: incidents.status, title: incidents.title, tenantProfileId: tenants.profileId })
    .from(incidents)
    .leftJoin(tenants, eq(tenants.id, incidents.tenantId))
    .where(and(eq(incidents.id, incidentId), eq(incidents.orgId, orgId)))
    .limit(1);
  if (!existing) return { status: 'not_found' };
  if (!canTransition(existing.status, to)) return { status: 'invalid_transition' };

  const notification = await buildStatusNotification(
    { orgId, incidentId, incidentTitle: existing.title, tenantProfileId: existing.tenantProfileId }, to,
  );
  const update = db.update(incidents).set(transitionPatch(to, now)).where(and(eq(incidents.id, incidentId), eq(incidents.orgId, orgId)));
  const event = db.insert(incidentStatusEvents).values({ orgId, incidentId, fromStatus: existing.status, toStatus: to, changedBy });
  if (notification) await db.batch([update, event, db.insert(notificationInbox).values(notification)]);
  else await db.batch([update, event]);

  if (to === 'solved') await recordPreventiveCompletion(orgId, incidentId, changedBy, now.toISOString().slice(0, 10));
  return { status: 'done' };
}

const hasOpenOrder = sql<number>`exists (
  select 1 from ${maintenanceOrders} mo join ${incidents} i on i.id = mo.incident_id
  where mo.task_id = ${assetTasks.id} and i.status <> 'solved'
)`;

/** Creates one order per preventive plan task that is due today or earlier. Safe to re-run. */
export async function generateDueOrders(today: string, orgId?: string): Promise<{ created: number }> {
  const tasks = await db
    .select({
      id: assetTasks.id,
      orgId: assetTasks.orgId,
      title: assetTasks.title,
      startsOn: assetTasks.startsOn,
      frequencyMonths: assetTasks.frequencyMonths,
      responsible: assetTasks.responsible,
      assetName: assets.name,
      assetCategory: assets.category,
      propertyId: assets.propertyId,
      lastDoneOn: max(assetTaskLogs.doneOn),
      hasOpenOrder,
    })
    .from(assetTasks)
    .innerJoin(assets, eq(assets.id, assetTasks.assetId))
    .leftJoin(assetTaskLogs, eq(assetTaskLogs.taskId, assetTasks.id))
    .where(orgId ? eq(assetTasks.orgId, orgId) : undefined)
    .groupBy(assetTasks.id)
    .limit(5000);

  const byId = new Map(tasks.map((task) => [task.id, task]));
  const due = ordersToGenerate(tasks.map((task) => ({ ...task, hasOpenOrder: Boolean(task.hasOpenOrder) })), today);

  let created = 0;
  for (const { taskId, dueOn } of due) {
    const task = byId.get(taskId)!;
    const incidentId = randomUUID();
    try {
      await db.batch([
        db.insert(incidents).values({
          id: incidentId,
          orgId: task.orgId,
          propertyId: task.propertyId,
          category: INCIDENT_CATEGORY_BY_ASSET[task.assetCategory] ?? 'other',
          title: `${task.assetName}: ${task.title}`,
          description: [`Preventive maintenance due ${dueOn}.`, task.responsible && `Responsible: ${task.responsible}`].filter(Boolean).join(' '),
          priority: 'medium',
          status: 'pending',
        }),
        db.insert(maintenanceOrders).values({ incidentId, orgId: task.orgId, taskId, dueOn }),
      ]);
      created += 1;
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  return { created };
}
