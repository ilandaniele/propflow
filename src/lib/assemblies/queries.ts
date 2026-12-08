import { and, desc, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { assemblies, assemblyAgendaItems, assemblyAttendance, assemblyVotes, documents, properties, tenants, units } from '@/lib/db/schema';
import { buildAssemblySummary } from './summary';
import type { AssemblySummary } from './summary';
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
      .select({ assemblyId: assemblyAttendance.assemblyId, unitId: assemblyAttendance.unitId })
      .from(assemblyAttendance)
      .where(and(eq(assemblyAttendance.orgId, orgId), inArray(assemblyAttendance.assemblyId, assemblyIds))),
    db
      .select({ agendaItemId: assemblyVotes.agendaItemId, unitId: assemblyVotes.unitId, choice: assemblyVotes.choice })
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

export async function setAssemblyStatus(orgId: string, assemblyId: string, status: 'open' | 'closed'): Promise<boolean> {
  const fromStatus = status === 'open' ? 'scheduled' : 'open';
  const rows = await db
    .update(assemblies)
    .set(status === 'closed' ? { status, closedAt: new Date() } : { status })
    .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), eq(assemblies.status, fromStatus)))
    .returning({ id: assemblies.id });
  return rows.length > 0;
}

export type AttendanceOutcome = 'saved' | 'not_found' | 'closed';

async function assemblyUnitTarget(orgId: string, assemblyId: string, unitId: string) {
  const [target] = await db
    .select({ status: assemblies.status })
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

  if (input.present) {
    await db
      .insert(assemblyAttendance)
      .values({ orgId: input.orgId, assemblyId: input.assemblyId, unitId: input.unitId, recordedBy: input.recordedBy })
      .onConflictDoNothing();
  } else {
    await db
      .delete(assemblyAttendance)
      .where(and(eq(assemblyAttendance.orgId, input.orgId), eq(assemblyAttendance.assemblyId, input.assemblyId), eq(assemblyAttendance.unitId, input.unitId)));
  }
  return 'saved';
}

/** Units the resident is linked to through their tenant records in this org. */
export async function residentUnits(orgId: string, profileId: string) {
  return db
    .selectDistinct({ id: units.id, label: units.label, propertyId: units.propertyId })
    .from(tenants)
    .innerJoin(units, and(eq(units.id, tenants.unitId), eq(units.orgId, orgId)))
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId), isNotNull(tenants.unitId)));
}

async function residentOwnsUnit(orgId: string, profileId: string, unitId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.orgId, orgId), eq(tenants.profileId, profileId), eq(tenants.unitId, unitId)))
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
    .select({ status: assemblies.status })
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

  const [, inserted] = await db.batch([
    db
      .insert(assemblyAttendance)
      .values({ orgId: input.orgId, assemblyId: input.assemblyId, unitId: input.unitId, recordedBy: input.profileId })
      .onConflictDoNothing(),
    db
      .insert(assemblyVotes)
      .values({ orgId: input.orgId, agendaItemId: input.agendaItemId, unitId: input.unitId, choice: input.choice, profileId: input.profileId })
      .onConflictDoNothing()
      .returning({ id: assemblyVotes.id }),
  ]);
  return inserted.length > 0 ? 'saved' : 'already_voted';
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

export async function attachMinutes(orgId: string, assemblyId: string, document: typeof documents.$inferInsert & { id: string }): Promise<boolean> {
  const [, updated] = await db.batch([
    db.insert(documents).values(document),
    db
      .update(assemblies)
      .set({ minutesDocumentId: document.id })
      .where(and(eq(assemblies.id, assemblyId), eq(assemblies.orgId, orgId), isNull(assemblies.minutesDocumentId), ne(assemblies.status, 'scheduled')))
      .returning({ id: assemblies.id }),
  ]);
  return updated.length > 0;
}
