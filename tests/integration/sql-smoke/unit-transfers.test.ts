import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' } }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin: vi.fn(async () => auth.ctx) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

async function seedDeveloperUnit() {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id);
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'admin' };
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id, { label: 'Dpto 101' });
  const { tenant: developer, contract } = await seedContract(db, org.id, unit.id, { startDate: '2025-06-01' });
  await db.update(schema.tenants).set({ isDeveloper: true, unitId: unit.id }).where(eq(schema.tenants.id, developer.id));
  const [feb, mar, apr] = await db.insert(schema.charges).values(['2026-02-01', '2026-03-01', '2026-04-01'].map((period) => ({
    orgId: org.id, contractId: contract.id, tenantId: developer.id, period, amount: '850.00', kind: 'rent', description: 'Renta', dueDate: period.replace(/01$/, '05'),
  }))).returning();
  const [lateFee] = await db.insert(schema.charges).values({
    orgId: org.id, contractId: contract.id, tenantId: developer.id, period: '2026-03-01', amount: '25.00', kind: 'late_fee', lateFeeSourceChargeId: feb.id, lateFeeSeq: 1,
  }).returning();
  return { org, profile, property, unit, developer, contract, charges: { feb, mar, apr, lateFee } };
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const chargesOfContract = (contractId: string) =>
  db.select().from(schema.charges).where(eq(schema.charges.contractId, contractId)).orderBy(asc(schema.charges.period), asc(schema.charges.kind));

describe('unit transfers (real SQL)', () => {
  it('prorates the delivery month, moves later months and keeps each party history', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { listDeliveredUnits, listPendingDeliveries } = await import('@/lib/unit-transfers/queries');
    const { org, unit, developer, contract, charges } = await seedDeveloperUnit();

    expect(await listPendingDeliveries(org.id)).toHaveLength(1);

    const result = await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', tenant_id: '', full_name: 'Ana Propietaria', email: 'ana@example.test' }));
    expect(result.error).toBeUndefined();

    const [transfer] = await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, org.id));
    expect(transfer).toMatchObject({ unitId: unit.id, fromContractId: contract.id, fromTenantId: developer.id, deliveryDate: '2026-03-11' });

    const [oldContract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, contract.id));
    expect(oldContract).toMatchObject({ status: 'terminated', actualExitDate: '2026-03-10', exitReason: 'unit_transfer' });
    const [newContract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, transfer.toContractId));
    expect(newContract).toMatchObject({ status: 'active', startDate: '2026-03-11', monthlyRent: '850.00', tenantId: transfer.toTenantId, unitId: unit.id });

    const developerCharges = await chargesOfContract(contract.id);
    expect(developerCharges.map((charge) => [charge.id, charge.amount, charge.tenantId])).toEqual([
      [charges.feb.id, '850.00', developer.id],
      [charges.lateFee.id, '25.00', developer.id],
      [charges.mar.id, '274.20', developer.id],
    ]);
    const ownerCharges = await chargesOfContract(transfer.toContractId);
    expect(ownerCharges.map((charge) => [charge.period, charge.amount, charge.kind, charge.tenantId])).toEqual([
      ['2026-03-01', '575.80', 'rent', transfer.toTenantId],
      ['2026-04-01', '850.00', 'rent', transfer.toTenantId],
    ]);
    expect(ownerCharges[1].id).toBe(charges.apr.id);

    const [owner] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, transfer.toTenantId));
    expect(owner).toMatchObject({ orgId: org.id, fullName: 'Ana Propietaria', email: 'ana@example.test', unitId: unit.id, isDeveloper: false });
    const [developerAfter] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, developer.id));
    expect(developerAfter.unitId).toBeNull();

    const activity = await db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, org.id));
    expect(activity.map((event) => event.action)).toContain('unit_transferred');

    expect(await listPendingDeliveries(org.id)).toHaveLength(0);
    expect(await listDeliveredUnits(org.id)).toEqual([expect.objectContaining({ unitId: unit.id, developerId: developer.id, ownerName: 'Ana Propietaria', deliveryDate: '2026-03-11' })]);
  });

  it('moves the whole month to an existing party when delivered on the 1st', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { org, property, unit, contract, charges } = await seedDeveloperUnit();
    const otherUnit = await seedUnit(db, org.id, property.id, { label: 'Dpto 102' });
    const { tenant: buyer } = await seedContract(db, org.id, otherUnit.id);

    const result = await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-01', tenant_id: buyer.id }));
    expect(result.error).toBeUndefined();

    const developerCharges = await chargesOfContract(contract.id);
    expect(developerCharges.map((charge) => charge.id)).toEqual([charges.feb.id, charges.lateFee.id]);
    const moved = await db.select().from(schema.charges).where(and(eq(schema.charges.tenantId, buyer.id), eq(schema.charges.orgId, org.id)));
    expect(moved.map((charge) => charge.amount).sort()).toEqual(['850.00', '850.00']);
  });

  it('refuses a closed delivery period and leaves everything untouched', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { org, unit, contract } = await seedDeveloperUnit();
    await db.insert(schema.periodCloses).values({ orgId: org.id, period: '2026-03', closedBy: auth.ctx.userId });

    const result = await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }));
    expect(result.error?.code).toBe('PERIOD_CLOSED');
    expect(await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, org.id))).toHaveLength(0);
    const [unchanged] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, contract.id));
    expect(unchanged.status).toBe('active');
    expect((await chargesOfContract(contract.id)).map((charge) => charge.amount)).toEqual(['850.00', '25.00', '850.00', '850.00']);
  });

  it('keeps organizations isolated', async () => {
    const { setTenantDeveloper, transferUnit } = await import('@/app/actions/unit-transfers');
    const victim = await seedDeveloperUnit();
    const attacker = await seedDeveloperUnit();

    const foreignUnit = await transferUnit({}, form({ unit_id: victim.unit.id, delivery_date: '2026-03-11', full_name: 'Mallory' }));
    expect(foreignUnit.error?.code).toBe('NOT_FOUND');
    const foreignParty = await transferUnit({}, form({ unit_id: attacker.unit.id, delivery_date: '2026-03-11', tenant_id: victim.developer.id }));
    expect(foreignParty.error?.code).toBe('NOT_FOUND');
    const foreignFlag = await setTenantDeveloper({}, form({ tenant_id: victim.developer.id, is_developer: 'false' }));
    expect(foreignFlag.error?.code).toBe('NOT_FOUND');

    const [victimContract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, victim.contract.id));
    expect(victimContract.status).toBe('active');
    const [victimDeveloper] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, victim.developer.id));
    expect(victimDeveloper.isDeveloper).toBe(true);
  });

  it('rejects a unit without an active contract and a second transfer of the same contract', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { org, property, unit } = await seedDeveloperUnit();
    const emptyUnit = await seedUnit(db, org.id, property.id, { label: 'Dpto 103' });

    expect((await transferUnit({}, form({ unit_id: emptyUnit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error?.code).toBe('NO_ACTIVE_CONTRACT');
    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2025-06-01', full_name: 'Ana' }))).error?.code).toBe('DELIVERY_BEFORE_START');

    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error).toBeUndefined();
    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Beto' }))).error?.code).toBe('DELIVERY_BEFORE_START');
  });
});
