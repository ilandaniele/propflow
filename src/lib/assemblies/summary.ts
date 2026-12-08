import { computeQuorum, resolveUnitWeights, sumWeights, tallyVotes } from './tally';
import type { ItemTally, VoteChoice } from './tally';

export type AssemblyStatus = 'scheduled' | 'open' | 'closed';

export interface AssemblyRow {
  id: string;
  propertyId: string;
  propertyName: string;
  title: string;
  scheduledAt: Date;
  meetingUrl: string | null;
  quorumPercent: number;
  status: string;
  closedAt: Date | null;
  minutesDocumentId: string | null;
}

export interface AssemblyRelations {
  agendaItems: { id: string; assemblyId: string; position: number; title: string }[];
  attendance: { assemblyId: string; unitId: string }[];
  votes: { agendaItemId: string; unitId: string; choice: string }[];
  units: { id: string; propertyId: string; label: string; coefficient: string | null }[];
}

export interface AssemblyUnit {
  id: string;
  label: string;
  coefficient: string | null;
  weight: number;
  present: boolean;
}

export interface AssemblyAgendaItem {
  id: string;
  title: string;
  tally: ItemTally;
  votesByUnit: Record<string, VoteChoice>;
}

export interface AssemblySummary extends Omit<AssemblyRow, 'status'> {
  status: AssemblyStatus;
  totalWeight: number;
  attendedWeight: number;
  quorum: { percent: number; reached: boolean };
  units: AssemblyUnit[];
  agenda: AssemblyAgendaItem[];
}

function asStatus(value: string): AssemblyStatus {
  return value === 'open' || value === 'closed' ? value : 'scheduled';
}

export function buildAssemblySummary(row: AssemblyRow, relations: AssemblyRelations): AssemblySummary {
  const propertyUnits = relations.units.filter((unit) => unit.propertyId === row.propertyId);
  const weights = resolveUnitWeights(propertyUnits);
  const presentIds = new Set(relations.attendance.filter((entry) => entry.assemblyId === row.id).map((entry) => entry.unitId));
  const totalWeight = sumWeights(weights, weights.keys());
  const attendedWeight = sumWeights(weights, [...presentIds].filter((unitId) => weights.has(unitId)));

  const agenda = relations.agendaItems
    .filter((item) => item.assemblyId === row.id)
    .sort((a, b) => a.position - b.position)
    .map((item) => {
      const itemVotes = relations.votes
        .filter((vote) => vote.agendaItemId === item.id && weights.has(vote.unitId))
        .map((vote) => ({ unitId: vote.unitId, choice: vote.choice as VoteChoice }));
      return {
        id: item.id,
        title: item.title,
        tally: tallyVotes(itemVotes, weights),
        votesByUnit: Object.fromEntries(itemVotes.map((vote) => [vote.unitId, vote.choice])),
      };
    });

  return {
    ...row,
    status: asStatus(row.status),
    totalWeight,
    attendedWeight,
    quorum: computeQuorum(attendedWeight, totalWeight, row.quorumPercent),
    units: propertyUnits
      .map((unit) => ({ id: unit.id, label: unit.label, coefficient: unit.coefficient, weight: weights.get(unit.id) ?? 0, present: presentIds.has(unit.id) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es', { numeric: true })),
    agenda,
  };
}

export interface MinutesSource {
  title: string;
  propertyName: string;
  scheduledAt: string;
  closedAt: string | null;
  meetingUrl: string | null;
  quorumPercent: number;
  quorum: { percent: number; reached: boolean };
  totalWeight: number;
  attendedWeight: number;
  units: { label: string; weight: number; present: boolean }[];
  agenda: { title: string; tally: ItemTally }[];
}

export function toMinutesSource(summary: AssemblySummary): MinutesSource {
  return {
    title: summary.title,
    propertyName: summary.propertyName,
    scheduledAt: summary.scheduledAt.toISOString(),
    closedAt: summary.closedAt?.toISOString() ?? null,
    meetingUrl: summary.meetingUrl,
    quorumPercent: summary.quorumPercent,
    quorum: summary.quorum,
    totalWeight: summary.totalWeight,
    attendedWeight: summary.attendedWeight,
    units: summary.units.map(({ label, weight, present }) => ({ label, weight, present })),
    agenda: summary.agenda.map(({ title, tally }) => ({ title, tally })),
  };
}
