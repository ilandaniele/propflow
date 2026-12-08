import { describe, it, expect } from 'vitest';
import { computeQuorum, formatWeight, percentOf, resolveUnitWeights, sumWeights, tallyVotes } from '@/lib/assemblies/tally';
import { AssemblyVoteSchema, CreateAssemblySchema, UnitCoefficientsSchema, coefficientsFromForm } from '@/lib/assemblies/schemas';
import { buildAssemblySummary, toMinutesSource } from '@/lib/assemblies/summary';

const PROPERTY_ID = '00000000-0000-4000-8000-000000000001';

describe('resolveUnitWeights', () => {
  it('uses coefficients when any unit has one, treating missing ones as zero', () => {
    const weights = resolveUnitWeights([
      { id: 'a', coefficient: '0.6' },
      { id: 'b', coefficient: null },
      { id: 'c', coefficient: 'junk' },
    ]);
    expect([...weights.values()]).toEqual([0.6, 0, 0]);
  });

  it('falls back to one unit, one vote when no coefficient is set', () => {
    const weights = resolveUnitWeights([{ id: 'a', coefficient: null }, { id: 'b', coefficient: '0' }]);
    expect([...weights.values()]).toEqual([1, 1]);
  });
});

describe('quorum math', () => {
  const weights = new Map([['a', 0.5], ['b', 0.3], ['c', 0.2]]);

  it('sums only known units', () => {
    expect(sumWeights(weights, ['a', 'c', 'ghost'])).toBeCloseTo(0.7);
  });

  it('reaches quorum at exactly the required percent', () => {
    expect(computeQuorum(0.5, 1, 50)).toEqual({ percent: 50, reached: true });
    expect(computeQuorum(0.49, 1, 50)).toEqual({ percent: 49, reached: false });
  });

  it('never reaches quorum with zero total weight', () => {
    expect(computeQuorum(0, 0, 1)).toEqual({ percent: 0, reached: false });
  });

  it('rounds percentages to two decimals', () => {
    expect(percentOf(1, 3)).toBe(33.33);
    expect(formatWeight(0.123456)).toBe('0.1235');
  });
});

describe('tallyVotes', () => {
  const weights = new Map([['a', 0.6], ['b', 0.3], ['c', 0.1]]);

  it('weights each unit vote by its coefficient', () => {
    const tally = tallyVotes([{ unitId: 'a', choice: 'no' }, { unitId: 'b', choice: 'yes' }, { unitId: 'c', choice: 'yes' }], weights);
    expect(tally.weights).toEqual({ yes: 0.4, no: 0.6, abstain: 0 });
    expect(tally.percents).toEqual({ yes: 40, no: 60, abstain: 0 });
    expect(tally.unitsVoted).toBe(3);
    expect(tally.approved).toBe(false);
  });

  it('ignores abstentions for approval and rejects ties', () => {
    expect(tallyVotes([{ unitId: 'a', choice: 'abstain' }, { unitId: 'c', choice: 'yes' }], weights).approved).toBe(true);
    const tie = new Map([['x', 1], ['y', 1]]);
    expect(tallyVotes([{ unitId: 'x', choice: 'yes' }, { unitId: 'y', choice: 'no' }], tie).approved).toBe(false);
  });

  it('returns an empty tally with no votes', () => {
    const tally = tallyVotes([], weights);
    expect(tally.votedWeight).toBe(0);
    expect(tally.percents).toEqual({ yes: 0, no: 0, abstain: 0 });
    expect(tally.approved).toBe(false);
  });
});

describe('buildAssemblySummary', () => {
  const row = {
    id: 'as1', propertyId: 'p1', propertyName: 'Torre', title: 'Ordinaria', scheduledAt: new Date('2026-12-15T00:00:00Z'),
    meetingUrl: null, quorumPercent: 60, status: 'open', closedAt: null, totalWeight: null, minutesDocumentId: null,
  };
  const relations = {
    agendaItems: [
      { id: 'i2', assemblyId: 'as1', position: 1, title: 'Second' },
      { id: 'i1', assemblyId: 'as1', position: 0, title: 'First' },
      { id: 'other', assemblyId: 'as2', position: 0, title: 'Other assembly' },
    ],
    attendance: [{ assemblyId: 'as1', unitId: 'u1', weight: 0.6 }, { assemblyId: 'as2', unitId: 'u2', weight: 0.4 }],
    votes: [{ agendaItemId: 'i1', unitId: 'u1', choice: 'yes', weight: 0.6 }, { agendaItemId: 'i1', unitId: 'foreign', choice: 'no', weight: 5 }],
    units: [
      { id: 'u2', propertyId: 'p1', label: 'A-10', coefficient: '0.4' },
      { id: 'u1', propertyId: 'p1', label: 'A-2', coefficient: '0.6' },
      { id: 'foreign', propertyId: 'p2', label: 'B-1', coefficient: '5' },
    ],
  };

  it('scopes agenda, attendance and votes to the assembly and its property units', () => {
    const summary = buildAssemblySummary(row, relations);
    expect(summary.agenda.map((item) => item.title)).toEqual(['First', 'Second']);
    expect(summary.units.map((unit) => unit.label)).toEqual(['A-2', 'A-10']);
    expect(summary.totalWeight).toBeCloseTo(1);
    expect(summary.quorum).toEqual({ percent: 60, reached: true });
    expect(summary.agenda[0].tally.unitsVoted).toBe(1);
    expect(summary.agenda[0].votesByUnit).toEqual({ u1: 'yes' });
  });

  it('tallies and measures quorum from stored weights, not from live coefficients', () => {
    const frozen = {
      ...relations,
      attendance: [{ assemblyId: 'as1', unitId: 'u1', weight: 0.25 }],
      votes: [{ agendaItemId: 'i1', unitId: 'u1', choice: 'yes', weight: 0.25 }],
    };
    const summary = buildAssemblySummary({ ...row, status: 'closed', totalWeight: 1 }, frozen);
    expect(summary.attendedWeight).toBeCloseTo(0.25);
    expect(summary.quorum).toEqual({ percent: 25, reached: false });
    expect(summary.agenda[0].tally.weights.yes).toBeCloseTo(0.25);
    expect(summary.units.find((unit) => unit.id === 'u1')?.weight).toBeCloseTo(0.25);
  });

  it('uses the frozen total weight when the assembly closed', () => {
    const summary = buildAssemblySummary({ ...row, status: 'closed', totalWeight: 2 }, relations);
    expect(summary.totalWeight).toBe(2);
    expect(summary.quorum).toEqual({ percent: 30, reached: false });
  });

  it('serializes a minutes source with ISO dates', () => {
    const source = toMinutesSource(buildAssemblySummary({ ...row, status: 'closed', closedAt: new Date('2026-12-15T02:00:00Z') }, relations));
    expect(source.closedAt).toBe('2026-12-15T02:00:00.000Z');
    expect(source.units).toEqual([{ label: 'A-2', weight: 0.6, present: true }, { label: 'A-10', weight: 0.4, present: false }]);
  });
});

describe('assembly schemas', () => {
  const valid = {
    property_id: PROPERTY_ID,
    title: 'Asamblea ordinaria',
    scheduled_at: '2026-12-15T19:00',
    meeting_url: 'https://meet.example.com/abc',
    quorum_percent: '50',
    agenda: ' Presupuesto \n\n Fachada \n',
  };

  it('parses agenda lines and Lima-local datetime', () => {
    const parsed = CreateAssemblySchema.parse(valid);
    expect(parsed.agenda).toEqual(['Presupuesto', 'Fachada']);
    expect(parsed.scheduled_at.toISOString()).toBe('2026-12-16T00:00:00.000Z');
    expect(parsed.quorum_percent).toBe(50);
  });

  it('accepts an empty meeting link but rejects non-https links', () => {
    expect(CreateAssemblySchema.parse({ ...valid, meeting_url: '' }).meeting_url).toBeUndefined();
    expect(CreateAssemblySchema.safeParse({ ...valid, meeting_url: 'http://meet.example.com' }).success).toBe(false);
    expect(CreateAssemblySchema.safeParse({ ...valid, meeting_url: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('rejects empty agendas, too many items and bad quorum', () => {
    expect(CreateAssemblySchema.safeParse({ ...valid, agenda: '\n \n' }).success).toBe(false);
    expect(CreateAssemblySchema.safeParse({ ...valid, agenda: Array.from({ length: 21 }, (_, i) => `item ${i}`).join('\n') }).success).toBe(false);
    expect(CreateAssemblySchema.safeParse({ ...valid, quorum_percent: '0' }).success).toBe(false);
    expect(CreateAssemblySchema.safeParse({ ...valid, quorum_percent: '101' }).success).toBe(false);
  });

  it('accepts only yes/no/abstain votes', () => {
    const base = { assembly_id: PROPERTY_ID, agenda_item_id: PROPERTY_ID, unit_id: PROPERTY_ID };
    expect(AssemblyVoteSchema.safeParse({ ...base, choice: 'yes' }).success).toBe(true);
    expect(AssemblyVoteSchema.safeParse({ ...base, choice: 'maybe' }).success).toBe(false);
  });

  it('collects coefficient fields and validates decimals', () => {
    const form = new FormData();
    form.set('property_id', PROPERTY_ID);
    form.set(`coefficient:${PROPERTY_ID}`, '0.25');
    const coefficients = coefficientsFromForm(form);
    expect(coefficients).toEqual({ [PROPERTY_ID]: '0.25' });
    expect(UnitCoefficientsSchema.safeParse({ property_id: PROPERTY_ID, coefficients }).success).toBe(true);
    expect(UnitCoefficientsSchema.safeParse({ property_id: PROPERTY_ID, coefficients: { [PROPERTY_ID]: '-1' } }).success).toBe(false);
    expect(UnitCoefficientsSchema.safeParse({ property_id: PROPERTY_ID, coefficients: { 'not-a-uuid': '1' } }).success).toBe(false);
  });
});
