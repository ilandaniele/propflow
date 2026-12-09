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

async function seedDeveloperUnit(options: { startDate?: string; endDate?: string; developer?: boolean } = {}) {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id);
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'admin' };
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id, { label: 'Dpto 101' });
  const { tenant: developer, contract } = await seedContract(db, org.id, unit.id, { startDate: options.startDate ?? '2025-06-01', endDate: options.endDate });
  await db.update(schema.tenants).set({ isDeveloper: options.developer ?? true, unitId: unit.id }).where(eq(schema.tenants.id, developer.id));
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
    // the buyer's March share was due on the 5th, before the delivery: it falls due on the delivery date
    expect(ownerCharges.map((charge) => charge.dueDate)).toEqual(['2026-03-11', '2026-04-05']);
    expect(developerCharges.find((charge) => charge.id === charges.mar.id)?.dueDate).toBe('2026-03-05');
    expect(ownerCharges[1].id).toBe(charges.apr.id);

    const [owner] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, transfer.toTenantId));
    expect(owner).toMatchObject({ orgId: org.id, fullName: 'Ana Propietaria', email: 'ana@example.test', unitId: unit.id, isDeveloper: false });
    const [developerAfter] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, developer.id));
    expect(developerAfter.unitId).toBeNull();

    const activity = await db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, org.id));
    expect(activity.find((event) => event.action === 'unit_transferred')?.summary).toBe('2026-03-11: Smoke Tenant → Ana Propietaria');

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
    // the unit now belongs to Ana, who is not a developer
    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-12', full_name: 'Beto' }))).error?.code).toBe('NOT_DEVELOPER');
  });
});

const transferInput = async (seed: Awaited<ReturnType<typeof seedDeveloperUnit>>, deliveryDate: string) => {
  const { listActiveContractHolders, loadSettlementInputs, loadTransferableCharges } = await import('@/lib/unit-transfers/queries');
  const [contract] = await listActiveContractHolders(seed.org.id, seed.unit.id);
  const rows = await loadTransferableCharges(seed.org.id, contract.id, deliveryDate.slice(0, 7));
  const settlement = await loadSettlementInputs(seed.org.id, contract.id);
  return {
    orgId: seed.org.id,
    actorId: seed.profile.id,
    unitId: seed.unit.id,
    deliveryDate,
    contract,
    newParty: { fullName: 'Ana Propietaria' },
    charges: rows,
    approvedPaymentCount: settlement.approvedCount,
  };
};

/** Nothing of the transfer is left behind: contract, party, history and every charge as seeded. */
const expectRolledBack = async (seed: Awaited<ReturnType<typeof seedDeveloperUnit>>, amounts = ['850.00', '25.00', '850.00', '850.00']) => {
  const [contract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, seed.contract.id));
  expect(contract).toMatchObject({ status: 'active', actualExitDate: null, exitReason: null });
  expect(await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, seed.org.id))).toHaveLength(0);
  expect(await db.select().from(schema.tenants).where(eq(schema.tenants.orgId, seed.org.id))).toHaveLength(1);
  expect(await db.select().from(schema.contracts).where(eq(schema.contracts.orgId, seed.org.id))).toHaveLength(1);
  expect((await chargesOfContract(seed.contract.id)).map((charge) => charge.amount)).toEqual(amounts);
  const [developer] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, seed.developer.id));
  expect(developer.unitId).toBe(seed.unit.id);
};

const failureOf = (run: Promise<unknown>) => run.then(() => undefined, (error: unknown) => error ?? new Error('rejected'));

describe('unit transfers: guards against state read earlier (real SQL)', () => {
  it('aborts and rolls back everything when a charge amount changed after the plan was made', async () => {
    const { executeUnitTransfer, isTransferConflict } = await import('@/lib/unit-transfers/transfer');
    const seed = await seedDeveloperUnit();
    const input = await transferInput(seed, '2026-03-11');

    await db.update(schema.charges).set({ amount: '900.00' }).where(eq(schema.charges.id, seed.charges.mar.id));

    expect(isTransferConflict(await failureOf(executeUnitTransfer(input)))).toBe(true);
    await expectRolledBack(seed, ['850.00', '25.00', '900.00', '850.00']);
  });

  it('aborts when a charge was e-invoiced after the plan was made', async () => {
    const { executeUnitTransfer, isTransferConflict } = await import('@/lib/unit-transfers/transfer');
    const seed = await seedDeveloperUnit();
    const input = await transferInput(seed, '2026-03-11');

    await db.insert(schema.einvoices).values({
      orgId: seed.org.id, chargeId: seed.charges.apr.id, docType: 'boleta', series: 'B001', number: 1, customerDocType: 'none',
      customerName: 'Cliente', total: '850.00', base: '720.34', igv: '129.66', provider: 'sandbox',
    });

    expect(isTransferConflict(await failureOf(executeUnitTransfer(input)))).toBe(true);
    await expectRolledBack(seed);
  });

  it('aborts when a payment link opened, a charge appeared or a payment was approved after the plan was made', async () => {
    const { executeUnitTransfer, isTransferConflict } = await import('@/lib/unit-transfers/transfer');
    const seed = await seedDeveloperUnit();
    const input = await transferInput(seed, '2026-03-11');

    await db.insert(schema.paymentIntents).values({
      orgId: seed.org.id, chargeId: seed.charges.apr.id, token: 'a'.repeat(64), provider: 'sandbox', amount: '850.00', expiresAt: new Date(Date.now() + 3_600_000),
    });
    expect(isTransferConflict(await failureOf(executeUnitTransfer(input)))).toBe(true);
    await db.delete(schema.paymentIntents).where(eq(schema.paymentIntents.orgId, seed.org.id));

    const [extra] = await db.insert(schema.charges).values({
      orgId: seed.org.id, contractId: seed.contract.id, tenantId: seed.developer.id, period: '2026-05-01', amount: '850.00', kind: 'rent', dueDate: '2026-05-05',
    }).returning();
    expect(isTransferConflict(await failureOf(executeUnitTransfer(input)))).toBe(true);
    await db.delete(schema.charges).where(eq(schema.charges.id, extra.id));

    await db.insert(schema.payments).values({
      orgId: seed.org.id, contractId: seed.contract.id, tenantId: seed.developer.id, amount: '100.00', paidAt: '2026-03-12', status: 'approved',
    });
    expect(isTransferConflict(await failureOf(executeUnitTransfer(input)))).toBe(true);
    await expectRolledBack(seed);
  });

  it('turns a second transfer of the same contract into a conflict', async () => {
    const { executeUnitTransfer, isTransferConflict } = await import('@/lib/unit-transfers/transfer');
    const seed = await seedDeveloperUnit();
    const input = await transferInput(seed, '2026-03-11');
    await executeUnitTransfer(input);

    expect(isTransferConflict(await failureOf(executeUnitTransfer({ ...input, newParty: { fullName: 'Beto' } })))).toBe(true);
    expect(await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, seed.org.id))).toHaveLength(1);
    expect(await db.select().from(schema.tenants).where(eq(schema.tenants.orgId, seed.org.id))).toHaveLength(2);
  });

  it('leaves e-invoiced, sanction and amenity charges with the developer and moves the common charge', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    const { org, profile, property, unit, developer, contract, charges } = seed;
    const [common] = await db.insert(schema.commonCharges).values({
      orgId: org.id, propertyId: property.id, description: 'Mantenimiento', totalAmount: '100.00', method: 'equal', period: '2026-05-01', dueDate: '2026-05-10',
    }).returning();
    const [sanctionCharge, amenityCharge, invoicedCharge, commonCharge, manualCharge] = await db.insert(schema.charges).values([
      { period: '2026-05-01', kind: 'rent', description: 'sanction' },
      { period: '2026-06-01', kind: 'rent', description: 'amenity' },
      { period: '2026-07-01', kind: 'rent', description: 'invoiced' },
      { period: '2026-05-01', kind: null, description: 'common', commonChargeId: common.id },
      { period: '2026-05-01', kind: null, description: 'manual' },
    ].map((row) => ({ orgId: org.id, contractId: contract.id, tenantId: developer.id, amount: '100.00', dueDate: '2026-08-10', ...row }))).returning();
    await db.insert(schema.sanctions).values({
      orgId: org.id, tenantId: developer.id, proposedBy: profile.id, kind: 'monetary', title: 'Ruido', reason: 'Ruido', amount: '100.00', linkedChargeId: sanctionCharge.id,
    });
    const [amenity] = await db.insert(schema.amenities).values({ orgId: org.id, propertyId: property.id, name: 'Sala', openTime: '08:00', closeTime: '20:00' }).returning();
    await db.insert(schema.amenityBookings).values({
      orgId: org.id, amenityId: amenity.id, unitId: unit.id, chargeId: amenityCharge.id, bookedOn: '2026-06-10', startTime: '10:00', endTime: '11:00',
    });
    await db.insert(schema.einvoices).values({
      orgId: org.id, chargeId: invoicedCharge.id, docType: 'boleta', series: 'B001', number: 1, customerDocType: 'none',
      customerName: 'Cliente', total: '100.00', base: '84.75', igv: '15.25', provider: 'sandbox',
    });

    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error).toBeUndefined();

    const kept = (await chargesOfContract(contract.id)).map((charge) => charge.id);
    expect(kept).toEqual(expect.arrayContaining([sanctionCharge.id, amenityCharge.id, invoicedCharge.id, manualCharge.id, charges.feb.id, charges.lateFee.id, charges.mar.id]));
    const [transfer] = await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, org.id));
    const moved = (await chargesOfContract(transfer.toContractId)).map((charge) => charge.id);
    expect(moved).toEqual(expect.arrayContaining([commonCharge.id, charges.apr.id]));
    expect(moved).toHaveLength(3);
    // the linked records still point at the charges that stayed
    const [sanction] = await db.select().from(schema.sanctions).where(eq(schema.sanctions.orgId, org.id));
    expect(sanction.linkedChargeId).toBe(sanctionCharge.id);
  });

  it('bumps the due date of moved charges to the delivery date and places a charge without period by its due date', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { org, unit, developer, contract } = await seedDeveloperUnit();
    const [lateDue, noPeriodLater, noPeriodEarlier] = await db.insert(schema.charges).values([
      { period: '2026-05-01', dueDate: '2026-03-01', description: 'late due' },
      { period: null, dueDate: '2026-04-20', description: 'no period later' },
      { period: null, dueDate: '2026-02-20', description: 'no period earlier' },
    ].map((row) => ({ orgId: org.id, contractId: contract.id, tenantId: developer.id, amount: '100.00', kind: 'rent', ...row }))).returning();

    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error).toBeUndefined();

    const [transfer] = await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, org.id));
    const owner = await chargesOfContract(transfer.toContractId);
    const byId = new Map(owner.map((charge) => [charge.id, charge]));
    expect(byId.get(lateDue.id)?.dueDate).toBe('2026-03-11');
    expect(byId.get(noPeriodLater.id)?.dueDate).toBe('2026-04-20');
    expect(byId.has(noPeriodEarlier.id)).toBe(false);
  });

  it('prorates by the days the developer held the unit when its contract began in the delivery month', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const { org, unit, contract, charges } = await seedDeveloperUnit({ startDate: '2026-03-05' });

    expect((await transferUnit({}, form({ unit_id: unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error).toBeUndefined();

    const [transfer] = await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, org.id));
    const developerMarch = (await chargesOfContract(contract.id)).find((charge) => charge.id === charges.mar.id);
    const ownerMarch = (await chargesOfContract(transfer.toContractId)).find((charge) => charge.period === '2026-03-01');
    // 6 days with the developer (5th to 10th), 21 with the owner (11th to 31st)
    expect([developerMarch?.amount, ownerMarch?.amount]).toEqual(['188.89', '661.11']);
  });
});

describe('unit transfers: who and when (real SQL)', () => {
  it('refuses a contract whose holder is not flagged as developer', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit({ developer: false });

    const result = await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }));
    expect(result.error?.code).toBe('NOT_DEVELOPER');
    await expectRolledBack(seed);
  });

  it('refuses a delivery date in the future, before the start and after the contract end', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit({ endDate: '2026-03-05' });
    const attempt = (date: string) => transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: date, full_name: 'Ana' }));

    expect((await attempt('2099-01-01')).error?.code).toBe('DELIVERY_IN_FUTURE');
    expect((await attempt('2025-06-01')).error?.code).toBe('DELIVERY_BEFORE_START');
    expect((await attempt('2026-03-06')).error?.code).toBe('DELIVERY_AFTER_END');
    await expectRolledBack(seed);
  });

  it('refuses a closed period reached through a charge due date or the exit date', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    await db.update(schema.charges).set({ dueDate: '2026-06-05' }).where(eq(schema.charges.id, seed.charges.apr.id));
    await db.insert(schema.periodCloses).values({ orgId: seed.org.id, period: '2026-06', closedBy: seed.profile.id });
    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error?.code).toBe('PERIOD_CLOSED');

    await db.delete(schema.periodCloses).where(eq(schema.periodCloses.orgId, seed.org.id));
    await db.insert(schema.periodCloses).values({ orgId: seed.org.id, period: '2026-02', closedBy: seed.profile.id });
    // delivered on March 1st the developer's contract ends on February 28th, a closed period
    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-01', full_name: 'Ana' }))).error?.code).toBe('PERIOD_CLOSED');
    await expectRolledBack(seed, ['850.00', '25.00', '850.00', '850.00']);
  });

  it('refuses a charge the developer already paid, partly or fully, but not when only older charges are paid', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    const pay = (amount: string, status = 'approved') => db.insert(schema.payments).values({
      orgId: seed.org.id, contractId: seed.contract.id, tenantId: seed.developer.id, amount, paidAt: '2026-03-02', status,
    });
    const attempt = () => transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }));

    // 1000 settles February (due the 5th) and 150 of March: March would be split with part of it already paid
    await pay('1000.00');
    expect((await attempt()).error?.code).toBe('TRANSFER_HAS_PAYMENTS');
    await expectRolledBack(seed);

    await db.delete(schema.payments).where(eq(schema.payments.orgId, seed.org.id));
    // a pending payment settles nothing; exactly February paid leaves everything to transfer uncovered
    await pay('5000.00', 'pending');
    await pay('850.00');
    expect((await attempt()).error).toBeUndefined();
  });

  it('refuses a charge with a pending or paid online payment link', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    await db.insert(schema.paymentIntents).values({
      orgId: seed.org.id, chargeId: seed.charges.apr.id, token: 'b'.repeat(64), provider: 'sandbox', amount: '850.00', expiresAt: new Date(Date.now() + 3_600_000),
    });

    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error?.code).toBe('TRANSFER_HAS_PAYMENT_INTENTS');
    await expectRolledBack(seed);

    await db.update(schema.paymentIntents).set({ status: 'expired' }).where(eq(schema.paymentIntents.orgId, seed.org.id));
    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error).toBeUndefined();
  });

  it('needs the contract to be named when the unit has several, and checks it belongs to the unit', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    const { contract: second } = await seedContract(db, seed.org.id, seed.unit.id, { startDate: '2025-07-01' });
    const otherUnit = await seedUnit(db, seed.org.id, seed.property.id, { label: 'Dpto 104' });
    const { contract: foreign } = await seedContract(db, seed.org.id, otherUnit.id);
    const attempt = (contractId: string) => transferUnit({}, form({ unit_id: seed.unit.id, contract_id: contractId, delivery_date: '2026-03-11', full_name: 'Ana' }));

    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error?.code).toBe('MULTIPLE_ACTIVE_CONTRACTS');
    expect((await attempt(foreign.id)).error?.code).toBe('NO_ACTIVE_CONTRACT');
    expect((await attempt(second.id)).error?.code).toBe('NOT_DEVELOPER');
    expect((await attempt(seed.contract.id)).error).toBeUndefined();
    const [ended] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, seed.contract.id));
    expect(ended.status).toBe('terminated');
    const [untouched] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, second.id));
    expect(untouched.status).toBe('active');
  });

  it('refuses a contract with too many charges instead of transferring part of them', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    const rows = Array.from({ length: 501 }, (_, index) => ({
      orgId: seed.org.id, contractId: seed.contract.id, tenantId: seed.developer.id, amount: '10.00', kind: 'rent',
      period: `${2027 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}-01`,
    }));
    for (let at = 0; at < rows.length; at += 6) await db.insert(schema.charges).values(rows.slice(at, at + 6));

    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', full_name: 'Ana' }))).error?.code).toBe('TOO_MANY_CHARGES');
    const [contract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, seed.contract.id));
    expect(contract.status).toBe('active');
  });

  it('keeps the unit an existing buyer already holds elsewhere and copies the contract terms', async () => {
    const { transferUnit } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();
    await db.update(schema.contracts).set({ deposit: '1700.00', durationMonths: 12 }).where(eq(schema.contracts.id, seed.contract.id));
    const otherUnit = await seedUnit(db, seed.org.id, seed.property.id, { label: 'Dpto 105' });
    const { tenant: buyer } = await seedContract(db, seed.org.id, otherUnit.id);
    await db.update(schema.tenants).set({ unitId: otherUnit.id }).where(eq(schema.tenants.id, buyer.id));

    expect((await transferUnit({}, form({ unit_id: seed.unit.id, delivery_date: '2026-03-11', tenant_id: buyer.id }))).error).toBeUndefined();

    const [after] = await db.select().from(schema.tenants).where(eq(schema.tenants.id, buyer.id));
    expect(after.unitId).toBe(otherUnit.id);
    const [transfer] = await db.select().from(schema.unitTransfers).where(eq(schema.unitTransfers.orgId, seed.org.id));
    const [newContract] = await db.select().from(schema.contracts).where(eq(schema.contracts.id, transfer.toContractId));
    expect(newContract).toMatchObject({ deposit: '1700.00', durationMonths: 12, tenantId: buyer.id });
  });

  it('records who flagged a developer', async () => {
    const { setTenantDeveloper } = await import('@/app/actions/unit-transfers');
    const seed = await seedDeveloperUnit();

    expect((await setTenantDeveloper({}, form({ tenant_id: seed.developer.id, is_developer: 'false' }))).error).toBeUndefined();
    const events = await db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, seed.org.id));
    expect(events.map((event) => [event.action, event.resourceId])).toContainEqual(['tenant_developer_updated', seed.developer.id]);
  });
});
