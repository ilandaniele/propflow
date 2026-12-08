import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { insertWhere } from '@/lib/db/insert-where';
import { assemblies, assemblyAgendaItems, assemblyAttendance, assemblyVotes, contracts, documents, properties, tenants, units } from '@/lib/db/schema';
import { buildAssemblySummary } from './summary';
import type { AssemblySummary } from './summary';
import { resolveUnitWeights, sumWeights } from './tally';
import type { VoteChoice } from './tally';

const RECENT_ASSEMBLIES_LIMIT = 30;

type AssemblyFilter = { assemblyId: string } | { propertyIds: string[] } | Record<string, never>;

function filterCondition(orgId: string, filter: AssemblyFilter) {
  if ('assemblyId' in filter) return and(eq(assemblies.orgId, orgId), eq(assemblies.id, filter.assemblyId));
  if ('propertyIds' in filter) return and(eq(assemblies.orgId, orgId), inArray(assemblies.propertyId, filter.propertyIds));
  return eq(assemblies.orgId, orgId);
}

export async function loadAssemblies(orgId: string, filter: AssemblyFilter = {}): Promise<AssemblySummary[]> {
  if ('propertyIds' in filter && filter.propertyIds.length === 0) return [];
  const rows = await db
    .select({
      id: assemblies.id,
      propertyId: assemblies.propertyId,
      propertyName: properties.name,
      title: assemblies.title,
      scheduledAt: assemblies.scheduledAt,
      meetingUrl: assemblies.meetingUrl,
      quorumPercent: assemblies.quorumPercent,
      status: assemblies.status,
      closedAt: assemblies.closedAt,
      totalWeight: assemblies.totalWeight,
      minutesDocumentId: assemblies.minutesDocumentId,
    })
    .from(assemblies)
    .innerJoin(properties, eq(properties.id, assemblies.propertyId))
    .where(filterCondition(orgId, filter))
    .orderBy(desc(assemblies.scheduledAt))
    .limit(RECENT_ASSEMBLIES_LIMIT);
  if (rows.length === 0) return [];

  const assemblyIds = rows.map((row) => row.id);
  const propertyIds = [...new Set(rows.map((row) => row.propertyId))];
  const [agendaItems, attendance, votes, unitRows] = await Promise.all([
    db
      .select({ id: assemblyAgendaItems.id, assemblyId: assemblyAgendaItems.assemblyId, position: assemblyAgendaItems.position, title: assemblyAgendaItems.title })
      .from(assemblyAgendaItems)
      .where(inArray(assemblyAgendaItems.assemblyId, assemblyIds)),
    db
      .select({ assemblyId: assemblyAttendance.assemblyId, unitId: assemblyAttendance.unitId, weight: assemblyAttendance.weight })
      .from(assemblyAttendance)
      .where(and(eq(assemblyAttendance.orgId, orgId), inArray(assemblyAttendance.assemblyId, assemblyIds))),
    db
      .select({ agendaItemId: assemblyVotes.agendaItemId, unitId: assemblyVotes.unitId, choice: assemblyVotes.choice, weight: assemblyVotes.weight })
      .from(assemblyVotes)
      .innerJoin(assemblyAgendaItems, eq(assemblyAgendaItems.id, assemblyVotes.agendaItemId))
      .where(and(eq(assemblyVotes.orgId, orgId), inArray(assemblyAgendaItems.assemblyId, assemblyIds))),
    db
      .select({ id: units.id, propertyId: units.propertyId, label: units.label, coefficient: units.coefficient })
      .from(units)
      .where(and(eq(units.orgId, orgId), inArray(units.propertyId, propertyIds))),
  ]);

  return rows.map((row) => buildAssemblySummary(row, { agendaItems, attendance, votes, units: unitRows }));
}

export async function loadAssembly(orgId: string, assemblyId: string): Promise<AssemblySummary | null> {
  const [summary] = await loadAssemblies(orgId, { assemblyId });
  return summary ?? null;
}

export async function listOrgProperties(orgId: string) {
  return db.select({ id: properties.id, name: properties.name }).from(properties).where(eq(properties.orgId, orgId)).orderBy(properties.name);
}

export async function insertAssembly(input: {
  orgId: string;
  createdBy: string;
  propertyId: string;
  title: string;
  scheduledAt: Date;
  meetingUrl: string | undefined;
  quorumPercent: number;
  agenda: string[];
}): Promise<string | null> {
  const [property] = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(eq(properties.id, input.propertyId), eq(properties.orgId, input.orgId)))
    .limit(1);
  if (!property) return null;

  const assemblyId = crypto.randomUUID();
  await db.batch([
    db.insert(assemblies).values({
      id: assemblyId,
      orgId: input.orgId,
      propertyId: input.propertyId,
      createdBy: input.createdBy,
      title: input.title,
      scheduledAt: input.scheduledAt,
      meetingUrl: input.meetingUrl ?? null,
      quorumPercent: input.quorumPercent,
    }),
    db.insert(assemblyAgendaItems).values(input.agenda.map((title, position) => ({ assemblyId, title, position }))),
  ]);
  return assemblyId;
}

/** Voting weight each unit of the property carries right now (coefficient, or one unit one vote when none is set). */
async function propertyUnitWeights(orgId: string, propertyId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ id: units.id, coefficient: units.coefficient })
    .from(units)
    .where(and(eq(units.orgId, orgId), eq(units.propertyId, propertyId)));
  return resolveUnitWeights(rows);
}

/** SQL guard for writes that must only land while the assembly is still in one of the given statuses. */
function assemblyHasStatus(orgId: string, assemblyId: string, statuses: ('scheduled' | 'open')[]) {
  return sql`EXISTS ${db
    .select({ one: sql`1` })
    .from(assemblies)
    .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), inArray(assemblies.status, statuses)))}`;
}

export async function setAssemblyStatus(orgId: string, assemblyId: string, status: 'open' | 'closed'): Promise<boolean> {
  const fromStatus = status === 'open' ? 'scheduled' : 'open';
  let closing: { closedAt: Date; totalWeight: number } | undefined;
  if (status === 'closed') {
    // Freeze the property's total weight so the quorum percent survives later coefficient edits.
    const [assembly] = await db
      .select({ propertyId: assemblies.propertyId })
      .from(assemblies)
      .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId)))
      .limit(1);
    if (!assembly) return false;
    const weights = await propertyUnitWeights(orgId, assembly.propertyId);
    closing = { closedAt: new Date(), totalWeight: sumWeights(weights, weights.keys()) };
  }
  const rows = await db
    .update(assemblies)
    .set(closing ? { status, ...closing } : { status })
    .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), eq(assemblies.status, fromStatus)))
    .returning({ id: assemblies.id });
  return rows.length > 0;
}

export type AttendanceOutcome = 'saved' | 'not_found' | 'closed';

async function assemblyUnitTarget(orgId: string, assemblyId: string, unitId: string) {
  const [target] = await db
    .select({ status: assemblies.status, propertyId: assemblies.propertyId })
    .from(assemblies)
    .innerJoin(units, and(eq(units.propertyId, assemblies.propertyId), eq(units.orgId, orgId)))
    .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), eq(units.id, unitId)))
    .limit(1);
  return target ?? null;
}

export async function setAttendance(input: { orgId: string; assemblyId: string; unitId: string; present: boolean; recordedBy: string }): Promise<AttendanceOutcome> {
  const target = await assemblyUnitTarget(input.orgId, input.assemblyId, input.unitId);
  if (!target) return 'not_found';
  if (target.status === 'closed') return 'closed';

  const notClosed = assemblyHasStatus(input.orgId, input.assemblyId, ['scheduled', 'open']);
  if (input.present) {
    const weight = (await propertyUnitWeights(input.orgId, target.propertyId)).get(input.unitId) ?? 0;
    await insertWhere(
      assemblyAttendance,
      { id: crypto.randomUUID(), orgId: input.orgId, assemblyId: input.assemblyId, unitId: input.unitId, weight, recordedBy: input.recordedBy, createdAt: Date.now() },
      notClosed,
    ).onConflictDoNothing();
  } else {
    await db
      .delete(assemblyAttendance)
      .where(and(
        eq(assemblyAttendance.orgId, input.orgId),
        eq(assemblyAttendance.assemblyId, input.assemblyId),
        eq(assemblyAttendance.unitId, input.unitId),
        notClosed,
      ));
  }
  return 'saved';
}

/** Units the resident currently lives in: their tenant record needs an active contract on the unit. */
export async function residentUnits(orgId: string, profileId: string) {
  return db
    .selectDistinct({ id: units.id, label: units.label, propertyId: units.propertyId })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.status, 'active')))
    .innerJoin(units, and(eq(units.id, contracts.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId)));
}

async function residentOwnsUnit(orgId: string, profileId: string, unitId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .innerJoin(contracts, and(eq(contracts.tenantId, tenants.id), eq(contracts.status, 'active')))
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId), eq(contracts.unitId, unitId)))
    .limit(1);
  return Boolean(row);
}

export type ResidentOutcome = 'saved' | 'not_found' | 'not_open' | 'closed' | 'already_voted' | 'forbidden_unit';

export async function residentCheckIn(input: { orgId: string; assemblyId: string; unitId: string; profileId: string }): Promise<ResidentOutcome> {
  if (!(await residentOwnsUnit(input.orgId, input.profileId, input.unitId))) return 'forbidden_unit';
  return setAttendance({ ...input, present: true, recordedBy: input.profileId });
}

export async function castAssemblyVote(input: {
  orgId: string;
  assemblyId: string;
  agendaItemId: string;
  unitId: string;
  profileId: string;
  choice: VoteChoice;
}): Promise<ResidentOutcome> {
  if (!(await residentOwnsUnit(input.orgId, input.profileId, input.unitId))) return 'forbidden_unit';

  const [target] = await db
    .select({ status: assemblies.status, propertyId: assemblies.propertyId })
    .from(assemblyAgendaItems)
    .innerJoin(assemblies, eq(assemblies.id, assemblyAgendaItems.assemblyId))
    .innerJoin(units, and(eq(units.propertyId, assemblies.propertyId), eq(units.orgId, input.orgId)))
    .where(and(
      eq(assemblyAgendaItems.id, input.agendaItemId),
      eq(assemblies.id, input.assemblyId),
      eq(assemblies.orgId, input.orgId),
      eq(units.id, input.unitId),
    ))
    .limit(1);
  if (!target) return 'not_found';
  if (target.status !== 'open') return 'not_open';

  // Both inserts re-check "open" in SQL, so a close landing after the read above cannot be outvoted.
  const weight = (await propertyUnitWeights(input.orgId, target.propertyId)).get(input.unitId) ?? 0;
  const now = Date.now();
  const isOpen = assemblyHasStatus(input.orgId, input.assemblyId, ['open']);
  const [, inserted] = await db.batch([
    insertWhere(
      assemblyAttendance,
      { id: crypto.randomUUID(), orgId: input.orgId, assemblyId: input.assemblyId, unitId: input.unitId, weight, recordedBy: input.profileId, createdAt: now },
      isOpen,
    ).onConflictDoNothing(),
    insertWhere(
      assemblyVotes,
      { id: crypto.randomUUID(), orgId: input.orgId, agendaItemId: input.agendaItemId, unitId: input.unitId, weight, choice: input.choice, profileId: input.profileId, createdAt: now },
      isOpen,
    )
      .onConflictDoNothing()
      .returning({ id: assemblyVotes.id }),
  ]);
  if (inserted.length > 0) return 'saved';

  const [current] = await db
    .select({ status: assemblies.status })
    .from(assemblies)
    .where(and(eq(assemblies.id, input.assemblyId), eq(assemblies.orgId, input.orgId)))
    .limit(1);
  return current?.status === 'open' ? 'already_voted' : 'not_open';
}

export async function saveUnitCoefficients(orgId: string, propertyId: string, coefficients: Record<string, string>): Promise<number> {
  const unitIds = Object.keys(coefficients);
  if (unitIds.length === 0) return 0;
  const owned = await db
    .select({ id: units.id })
    .from(units)
    .where(and(eq(units.orgId, orgId), eq(units.propertyId, propertyId), inArray(units.id, unitIds)));
  if (owned.length === 0) return 0;

  const [first, ...rest] = owned.map((unit) =>
    db
      .update(units)
      .set({ coefficient: coefficients[unit.id] || null, updatedAt: new Date() })
      .where(and(eq(units.id, unit.id), eq(units.orgId, orgId))),
  );
  await db.batch([first, ...rest]);
  return owned.length;
}

export type MinutesTarget = { propertyId: string; title: string } | 'not_found' | 'not_closed' | 'exists';

export async function minutesTarget(orgId: string, assemblyId: string): Promise<MinutesTarget> {
  const [row] = await db
    .select({ propertyId: assemblies.propertyId, title: assemblies.title, status: assemblies.status, minutesDocumentId: assemblies.minutesDocumentId })
    .from(assemblies)
    .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId)))
    .limit(1);
  if (!row) return 'not_found';
  if (row.status !== 'closed') return 'not_closed';
  if (row.minutesDocumentId) return 'exists';
  return { propertyId: row.propertyId, title: row.title };
}

/** Links the minutes to a closed assembly; if it cannot be linked, the just-inserted document row is removed again. */
export async function attachMinutes(orgId: string, assemblyId: string, document: typeof documents.$inferInsert & { id: string }): Promise<boolean> {
  const [, updated] = await db.batch([
    db.insert(documents).values(document),
    db
      .update(assemblies)
      .set({ minutesDocumentId: document.id })
      .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), isNull(assemblies.minutesDocumentId), eq(assemblies.status, 'closed')))
      .returning({ id: assemblies.id }),
  ]);
  if (updated.length > 0) return true;
  await db.delete(documents).where(and(eq(documents.id, document.id), eq(documents.orgId, orgId)));
  return false;
}
