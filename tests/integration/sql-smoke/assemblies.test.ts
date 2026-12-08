import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, type SmokeDb } from './setup';
import {
  attachMinutes,
  castAssemblyVote,
  insertAssembly,
  loadAssemblies,
  loadAssembly,
  residentCheckIn,
  residentUnits,
  saveUnitCoefficients,
  setAssemblyStatus,
  setAttendance,
} from '@/lib/assemblies/queries';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));

let smoke: { db: SmokeDb; close: () => Promise<void> };

beforeAll(async () => {
  smoke = await createSmokeDb();
  dbBox.current = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

async function seedResident(orgId: string, unitId: string, label: string) {
  const profile = await seedProfile(smoke.db, orgId, { role: 'tenant', email: `${label}-${crypto.randomUUID()}@example.com` });
  const [tenant] = await smoke.db.insert(schema.tenants).values({ orgId, fullName: `Resident ${label}`, unitId, profileId: profile.id }).returning();
  await smoke.db.insert(schema.contracts).values({ orgId, tenantId: tenant.id, unitId, startDate: '2024-01-01', monthlyRent: '850.00', status: 'active' });
  return profile;
}

async function seedAssemblyScenario() {
  const org = await seedOrg(smoke.db);
  const admin = await seedProfile(smoke.db, org.id, { role: 'admin', email: `admin-${crypto.randomUUID()}@example.com` });
  const property = await seedProperty(smoke.db, org.id);
  const big = await seedUnit(smoke.db, org.id, property.id, { label: 'A-1', coefficient: '0.6' });
  const mid = await seedUnit(smoke.db, org.id, property.id, { label: 'A-2', coefficient: '0.3' });
  const small = await seedUnit(smoke.db, org.id, property.id, { label: 'A-3', coefficient: '0.1' });
  const bigResident = await seedResident(org.id, big.id, 'big');
  const midResident = await seedResident(org.id, mid.id, 'mid');
  const smallResident = await seedResident(org.id, small.id, 'small');

  const assemblyId = await insertAssembly({
    orgId: org.id,
    createdBy: admin.id,
    propertyId: property.id,
    title: 'Asamblea ordinaria',
    scheduledAt: new Date('2026-12-15T19:00:00-05:00'),
    meetingUrl: 'https://meet.example.com/abc',
    quorumPercent: 50,
    agenda: ['Presupuesto 2027', 'Pintar fachada'],
  });
  if (!assemblyId) throw new Error('assembly not created');
  const assembly = await loadAssembly(org.id, assemblyId);
  if (!assembly) throw new Error('assembly not loaded');
  return { org, admin, property, big, mid, small, bigResident, midResident, smallResident, assemblyId, assembly };
}

describe('assemblies (real SQL)', () => {
  it('creates an assembly with ordered agenda, property units and zero quorum', async () => {
    const { assembly, property } = await seedAssemblyScenario();
    expect(assembly.status).toBe('scheduled');
    expect(assembly.propertyId).toBe(property.id);
    expect(assembly.agenda.map((item) => item.title)).toEqual(['Presupuesto 2027', 'Pintar fachada']);
    expect(assembly.units.map((unit) => unit.label)).toEqual(['A-1', 'A-2', 'A-3']);
    expect(assembly.totalWeight).toBeCloseTo(1);
    expect(assembly.quorum).toEqual({ percent: 0, reached: false });
  });

  it('refuses to create an assembly for another org property', async () => {
    const { org, admin } = await seedAssemblyScenario();
    const otherOrg = await seedOrg(smoke.db);
    const otherProperty = await seedProperty(smoke.db, otherOrg.id);
    const created = await insertAssembly({
      orgId: org.id,
      createdBy: admin.id,
      propertyId: otherProperty.id,
      title: 'Intrusa',
      scheduledAt: new Date(),
      meetingUrl: undefined,
      quorumPercent: 50,
      agenda: ['x'],
    });
    expect(created).toBeNull();
  });

  it('computes quorum on weighted attendance', async () => {
    const { org, admin, assemblyId, mid, small, big } = await seedAssemblyScenario();
    await setAttendance({ orgId: org.id, assemblyId, unitId: mid.id, present: true, recordedBy: admin.id });
    await setAttendance({ orgId: org.id, assemblyId, unitId: small.id, present: true, recordedBy: admin.id });
    let assembly = await loadAssembly(org.id, assemblyId);
    expect(assembly?.quorum).toEqual({ percent: 40, reached: false });

    await setAttendance({ orgId: org.id, assemblyId, unitId: big.id, present: true, recordedBy: admin.id });
    await setAttendance({ orgId: org.id, assemblyId, unitId: small.id, present: false, recordedBy: admin.id });
    assembly = await loadAssembly(org.id, assemblyId);
    expect(assembly?.quorum).toEqual({ percent: 90, reached: true });
  });

  it('tallies votes by coefficient, one vote per unit, only while open', async () => {
    const { org, assemblyId, assembly, big, mid, small, bigResident, midResident, smallResident } = await seedAssemblyScenario();
    const itemId = assembly.agenda[0].id;
    const vote = (unitId: string, profileId: string, choice: 'yes' | 'no' | 'abstain') =>
      castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: itemId, unitId, profileId, choice });

    expect(await vote(big.id, bigResident.id, 'no')).toBe('not_open');
    expect(await setAssemblyStatus(org.id, assemblyId, 'open')).toBe(true);

    expect(await vote(big.id, bigResident.id, 'no')).toBe('saved');
    expect(await vote(mid.id, midResident.id, 'yes')).toBe('saved');
    expect(await vote(small.id, smallResident.id, 'yes')).toBe('saved');
    expect(await vote(big.id, bigResident.id, 'yes')).toBe('already_voted');

    const after = await loadAssembly(org.id, assemblyId);
    const tally = after!.agenda[0].tally;
    expect(tally.unitsVoted).toBe(3);
    expect(tally.weights.yes).toBeCloseTo(0.4);
    expect(tally.weights.no).toBeCloseTo(0.6);
    expect(tally.approved).toBe(false);
    expect(after!.quorum.reached).toBe(true);
    expect(after!.agenda[1].tally.unitsVoted).toBe(0);

    expect(await setAssemblyStatus(org.id, assemblyId, 'closed')).toBe(true);
    expect(await vote(mid.id, midResident.id, 'yes')).toBe('not_open');
  });

  it('rejects a resident voting or checking in for a unit that is not theirs', async () => {
    const { org, assemblyId, assembly, big, midResident } = await seedAssemblyScenario();
    await setAssemblyStatus(org.id, assemblyId, 'open');
    expect(await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: assembly.agenda[0].id, unitId: big.id, profileId: midResident.id, choice: 'yes' }))
      .toBe('forbidden_unit');
    expect(await residentCheckIn({ orgId: org.id, assemblyId, unitId: big.id, profileId: midResident.id })).toBe('forbidden_unit');
  });

  it('requires an active contract on the unit to vote or check in', async () => {
    const { org, assemblyId, assembly, big, bigResident } = await seedAssemblyScenario();
    await setAssemblyStatus(org.id, assemblyId, 'open');
    await smoke.db.update(schema.contracts).set({ status: 'terminated' }).where(eq(schema.contracts.unitId, big.id));

    expect(await residentUnits(org.id, bigResident.id)).toEqual([]);
    expect(await residentCheckIn({ orgId: org.id, assemblyId, unitId: big.id, profileId: bigResident.id })).toBe('forbidden_unit');
    expect(await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: assembly.agenda[0].id, unitId: big.id, profileId: bigResident.id, choice: 'yes' }))
      .toBe('forbidden_unit');
  });

  it('freezes closed results against later coefficient edits', async () => {
    const { org, admin, property, assemblyId, assembly, big, mid, small, bigResident, midResident } = await seedAssemblyScenario();
    await setAssemblyStatus(org.id, assemblyId, 'open');
    const itemId = assembly.agenda[0].id;
    await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: itemId, unitId: big.id, profileId: bigResident.id, choice: 'no' });
    await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: itemId, unitId: mid.id, profileId: midResident.id, choice: 'yes' });
    await setAssemblyStatus(org.id, assemblyId, 'closed');

    await saveUnitCoefficients(org.id, property.id, { [big.id]: '0.01', [mid.id]: '5', [small.id]: '5' });
    expect(await setAttendance({ orgId: org.id, assemblyId, unitId: small.id, present: true, recordedBy: admin.id })).toBe('closed');

    const closed = await loadAssembly(org.id, assemblyId);
    expect(closed?.totalWeight).toBeCloseTo(1);
    expect(closed?.attendedWeight).toBeCloseTo(0.9);
    expect(closed?.quorum).toEqual({ percent: 90, reached: true });
    expect(closed?.agenda[0].tally.weights.no).toBeCloseTo(0.6);
    expect(closed?.agenda[0].tally.weights.yes).toBeCloseTo(0.3);
  });

  it('drops a vote that races with the assembly closing', async () => {
    const { org, assemblyId, assembly, big, bigResident } = await seedAssemblyScenario();
    await setAssemblyStatus(org.id, assemblyId, 'open');
    const batch = smoke.db.batch.bind(smoke.db);
    const spy = vi.spyOn(smoke.db, 'batch').mockImplementationOnce(async (statements) => {
      await setAssemblyStatus(org.id, assemblyId, 'closed');
      return batch(statements);
    });

    const outcome = await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: assembly.agenda[0].id, unitId: big.id, profileId: bigResident.id, choice: 'yes' });
    spy.mockRestore();
    expect(outcome).toBe('not_open');
    expect(await smoke.db.select().from(schema.assemblyVotes).where(eq(schema.assemblyVotes.orgId, org.id))).toHaveLength(0);
    expect(await smoke.db.select().from(schema.assemblyAttendance).where(eq(schema.assemblyAttendance.assemblyId, assemblyId))).toHaveLength(0);
  });

  it('stores the unit weight on attendance and votes when unit coefficients are unset', async () => {
    const org = await seedOrg(smoke.db);
    const admin = await seedProfile(smoke.db, org.id, { role: 'admin', email: `admin-${crypto.randomUUID()}@example.com` });
    const property = await seedProperty(smoke.db, org.id);
    const unit = await seedUnit(smoke.db, org.id, property.id, { label: 'B-1' });
    await seedUnit(smoke.db, org.id, property.id, { label: 'B-2' });
    const resident = await seedResident(org.id, unit.id, 'flat');
    const assemblyId = (await insertAssembly({
      orgId: org.id, createdBy: admin.id, propertyId: property.id, title: 'Flat', scheduledAt: new Date(), meetingUrl: undefined, quorumPercent: 50, agenda: ['x'],
    }))!;
    const assembly = (await loadAssembly(org.id, assemblyId))!;
    await setAssemblyStatus(org.id, assemblyId, 'open');
    expect(await castAssemblyVote({ orgId: org.id, assemblyId, agendaItemId: assembly.agenda[0].id, unitId: unit.id, profileId: resident.id, choice: 'yes' })).toBe('saved');

    const [attendance] = await smoke.db.select().from(schema.assemblyAttendance).where(eq(schema.assemblyAttendance.assemblyId, assemblyId));
    const [vote] = await smoke.db.select().from(schema.assemblyVotes).where(eq(schema.assemblyVotes.orgId, org.id));
    expect([attendance.weight, vote.weight]).toEqual([1, 1]);
    expect((await loadAssembly(org.id, assemblyId))?.quorum).toEqual({ percent: 50, reached: true });
  });

  it('attaches minutes only to closed assemblies and drops the document otherwise', async () => {
    const { org, property, assemblyId } = await seedAssemblyScenario();
    const minutes = () => ({
      id: crypto.randomUUID(), orgId: org.id, propertyId: property.id, name: 'Acta', category: 'other', storagePath: `${org.id}/documents/acta.pdf`,
      mimeType: 'application/pdf', sizeBytes: 10,
    });
    const documentsOf = () => smoke.db.select().from(schema.documents).where(eq(schema.documents.orgId, org.id));

    expect(await attachMinutes(org.id, assemblyId, minutes())).toBe(false);
    await setAssemblyStatus(org.id, assemblyId, 'open');
    expect(await attachMinutes(org.id, assemblyId, minutes())).toBe(false);
    expect(await documentsOf()).toHaveLength(0);

    await setAssemblyStatus(org.id, assemblyId, 'closed');
    expect(await attachMinutes(org.id, assemblyId, minutes())).toBe(true);
    expect(await attachMinutes(org.id, assemblyId, minutes())).toBe(false);
    expect(await documentsOf()).toHaveLength(1);
  });

  it('isolates assemblies across orgs (IDOR)', async () => {
    const { org, assemblyId, assembly, big, bigResident } = await seedAssemblyScenario();
    const otherOrg = await seedOrg(smoke.db);
    const otherAdmin = await seedProfile(smoke.db, otherOrg.id, { role: 'admin', email: `oa-${crypto.randomUUID()}@example.com` });

    expect(await loadAssembly(otherOrg.id, assemblyId)).toBeNull();
    expect(await setAssemblyStatus(otherOrg.id, assemblyId, 'open')).toBe(false);
    expect(await setAttendance({ orgId: otherOrg.id, assemblyId, unitId: big.id, present: true, recordedBy: otherAdmin.id })).toBe('not_found');
    expect(await saveUnitCoefficients(otherOrg.id, assembly.propertyId, { [big.id]: '0.99' })).toBe(0);

    await setAssemblyStatus(org.id, assemblyId, 'open');
    expect(await castAssemblyVote({ orgId: otherOrg.id, assemblyId, agendaItemId: assembly.agenda[0].id, unitId: big.id, profileId: bigResident.id, choice: 'yes' }))
      .toBe('forbidden_unit');
    const reloaded = await loadAssembly(org.id, assemblyId);
    expect(reloaded?.units.find((unit) => unit.id === big.id)?.coefficient).toBe('0.6');
  });

  it('lists only assemblies of the resident properties and keeps one attendance row per unit', async () => {
    const { org, admin, assemblyId, big, bigResident } = await seedAssemblyScenario();
    const otherProperty = await seedProperty(smoke.db, org.id, { name: 'Other building' });
    await insertAssembly({
      orgId: org.id, createdBy: admin.id, propertyId: otherProperty.id, title: 'Otra', scheduledAt: new Date(), meetingUrl: undefined, quorumPercent: 50, agenda: ['x'],
    });

    const units = await residentUnits(org.id, bigResident.id);
    expect(units.map((unit) => unit.id)).toEqual([big.id]);
    const visible = await loadAssemblies(org.id, { propertyIds: units.map((unit) => unit.propertyId) });
    expect(visible.map((assembly) => assembly.id)).toEqual([assemblyId]);

    expect(await residentCheckIn({ orgId: org.id, assemblyId, unitId: big.id, profileId: bigResident.id })).toBe('saved');
    expect(await residentCheckIn({ orgId: org.id, assemblyId, unitId: big.id, profileId: bigResident.id })).toBe('saved');
    const rows = await smoke.db.select().from(schema.assemblyAttendance);
    expect(rows.filter((row) => row.assemblyId === assemblyId)).toHaveLength(1);
  });

  it('updates coefficients only for units of the given property', async () => {
    const { org, property, big, mid, assemblyId } = await seedAssemblyScenario();
    expect(await saveUnitCoefficients(org.id, property.id, { [big.id]: '2', [mid.id]: '' })).toBe(2);
    const assembly = await loadAssembly(org.id, assemblyId);
    expect(assembly?.units.map((unit) => unit.coefficient)).toEqual(['2', null, '0.1']);
    expect(assembly?.totalWeight).toBeCloseTo(2.1);
  });
});
