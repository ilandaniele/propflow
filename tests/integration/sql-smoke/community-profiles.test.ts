import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin' }, denied: false }));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => {
    if (auth.denied) throw new Error('UNAUTHORIZED');
    return auth.ctx;
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));

const TODAY = '2026-04-15';

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

async function seedResident(orgId: string, propertyId: string, label: string, email: string) {
  const unit = await seedUnit(db, orgId, propertyId, { label });
  const profile = await seedProfile(db, orgId, { role: 'tenant', fullName: label, email });
  const { tenant, contract } = await seedContract(db, orgId, unit.id);
  await db.update(schema.tenants).set({ profileId: profile.id, unitId: unit.id }).where(eq(schema.tenants.id, tenant.id));
  await db.insert(schema.charges).values([
    { orgId, contractId: contract.id, tenantId: tenant.id, period: '2026-03-01', amount: '850.00', kind: 'rent', description: 'Renta', dueDate: '2026-03-05' },
    { orgId, contractId: contract.id, tenantId: tenant.id, period: '2026-05-01', amount: '850.00', kind: 'rent', description: 'Renta', dueDate: '2026-05-05' },
  ]);
  const [payment] = await db.insert(schema.payments).values({
    orgId, contractId: contract.id, tenantId: tenant.id, amount: '300.00', paidAt: '2026-03-04', status: 'approved',
  }).returning();
  const [incident] = await db.insert(schema.incidents).values({
    orgId, tenantId: tenant.id, unitId: unit.id, category: 'plumbing', title: 'Fuga', description: 'Fuga en baño',
  }).returning();
  return { unit, profile, tenant, contract, payment, incident };
}

async function seedCommunity() {
  const org = await seedOrg(db);
  const admin = await seedProfile(db, org.id, { email: `admin-${org.id}@example.test` });
  const property = await seedProperty(db, org.id, { name: 'Torre Norte' });
  const otherProperty = await seedProperty(db, org.id, { name: 'Torre Sur' });
  const residentA = await seedResident(org.id, property.id, 'A-101', `a-${org.id}@example.test`);
  const residentB = await seedResident(org.id, property.id, 'B-202', `b-${org.id}@example.test`);
  const outsider = await seedResident(org.id, otherProperty.id, 'S-303', `s-${org.id}@example.test`);
  auth.ctx = { userId: admin.id, orgId: org.id, role: 'admin' };
  auth.denied = false;
  return { org, admin, property, otherProperty, residentA, residentB, outsider };
}

describe('community profiles (real SQL)', () => {
  it('residents cannot read another resident receipts, incidents or balances', async () => {
    const { loadPaymentReceipt } = await import('@/lib/receipts/payment-receipt');
    const { tenantOwnsIncident } = await import('@/lib/incidents/ownership');
    const { loadContractBalances } = await import('@/lib/finance/contract-balances');
    const { org, residentA, residentB } = await seedCommunity();

    expect(await loadPaymentReceipt(org.id, residentA.payment.id, residentA.profile.id)).not.toBeNull();
    expect(await loadPaymentReceipt(org.id, residentB.payment.id, residentA.profile.id)).toBeNull();
    expect(await tenantOwnsIncident(org.id, residentA.profile.id, residentA.incident.id)).toBe(true);
    expect(await tenantOwnsIncident(org.id, residentA.profile.id, residentB.incident.id)).toBe(false);

    const balances = await loadContractBalances(org.id, { tenantId: residentA.tenant.id }, TODAY);
    expect(balances.map((row) => row.contractId)).toEqual([residentA.contract.id]);
  });

  it('admins grant and revoke the committee role, recorded in activity', async () => {
    const { grantCommittee, revokeCommittee } = await import('@/app/actions/community-roles');
    const { committeePropertiesFor } = await import('@/lib/community-roles/queries');
    const { org, property, residentA } = await seedCommunity();
    const fields = { tenant_id: residentA.tenant.id, property_id: property.id };

    expect((await grantCommittee({}, form(fields))).error).toBeUndefined();
    expect((await grantCommittee({}, form(fields))).error).toBeUndefined();
    expect(await committeePropertiesFor(org.id, residentA.profile.id)).toEqual([{ id: property.id, name: 'Torre Norte' }]);

    expect((await revokeCommittee({}, form(fields))).error).toBeUndefined();
    expect(await committeePropertiesFor(org.id, residentA.profile.id)).toEqual([]);
    expect((await revokeCommittee({}, form(fields))).error).toBeDefined();

    const events = await db.select().from(schema.activityEvents).where(eq(schema.activityEvents.orgId, org.id));
    expect(events.map((event) => event.action).sort()).toEqual(['committee_role_granted', 'committee_role_revoked']);
  });

  it('rejects non-admins and tenants or properties of another org', async () => {
    const { grantCommittee } = await import('@/app/actions/community-roles');
    const other = await seedCommunity();
    const { property, residentA } = await seedCommunity();

    expect((await grantCommittee({}, form({ tenant_id: other.residentA.tenant.id, property_id: property.id }))).error).toBeDefined();
    expect((await grantCommittee({}, form({ tenant_id: residentA.tenant.id, property_id: other.property.id }))).error).toBeDefined();
    auth.denied = true;
    expect((await grantCommittee({}, form({ tenant_id: residentA.tenant.id, property_id: property.id }))).error).toBeDefined();
    expect(await db.select().from(schema.communityRoles).where(eq(schema.communityRoles.tenantId, residentA.tenant.id))).toEqual([]);
  });

  it('the committee report covers only its property, with unit labels and balances', async () => {
    const { grantCommittee } = await import('@/app/actions/community-roles');
    const { committeePropertiesFor } = await import('@/lib/community-roles/queries');
    const { loadCommitteeReport } = await import('@/lib/community-roles/report');
    const other = await seedCommunity();
    const { org, property, residentA } = await seedCommunity();
    await grantCommittee({}, form({ tenant_id: residentA.tenant.id, property_id: property.id }));

    expect(await committeePropertiesFor(other.org.id, residentA.profile.id)).toEqual([]);

    const report = await loadCommitteeReport(org.id, property.id, '2026-03', TODAY);
    expect(report.units.map((unit) => unit.unitLabel).sort()).toEqual(['A-101', 'B-202']);
    expect(report.units[0]).toEqual({ unitId: expect.any(String), unitLabel: expect.any(String), balanceCents: 140000, overdueCents: 55000 });
    expect(report.totals).toEqual({ balanceCents: 280000, overdueCents: 110000, unitsInArrears: 2 });

    const crossOrg = await loadCommitteeReport(other.org.id, property.id, '2026-03', TODAY);
    expect(crossOrg.units).toEqual([]);
  });

  it('a developer sees only the contracts it holds or held', async () => {
    const { portalProfilesFor } = await import('@/lib/community-roles/queries');
    const { loadContractBalances } = await import('@/lib/finance/contract-balances');
    const { org, residentA, residentB } = await seedCommunity();
    await db.update(schema.tenants).set({ isDeveloper: true }).where(eq(schema.tenants.id, residentA.tenant.id));
    await db.update(schema.contracts).set({ status: 'terminated' }).where(eq(schema.contracts.id, residentA.contract.id));

    expect(await portalProfilesFor(org.id, residentA.profile.id)).toMatchObject({ tenantId: residentA.tenant.id, isDeveloper: true, isCommittee: false });
    expect(await portalProfilesFor(org.id, residentB.profile.id)).toMatchObject({ isDeveloper: false });

    const rows = await loadContractBalances(org.id, { tenantId: residentA.tenant.id }, TODAY);
    expect(rows).toEqual([expect.objectContaining({ contractId: residentA.contract.id, contractStatus: 'terminated', chargedCents: 170000, paidCents: 30000, balanceCents: 140000, overdueCents: 55000 })]);

    const other = await seedCommunity();
    expect(await loadContractBalances(other.org.id, { tenantId: residentA.tenant.id }, TODAY)).toEqual([]);
  });

  it('committee access needs residency: grant is rejected without an active contract there and a move-out ends it', async () => {
    const { grantCommittee } = await import('@/app/actions/community-roles');
    const { committeePropertiesFor, portalProfilesFor } = await import('@/lib/community-roles/queries');
    const { org, property, otherProperty, residentA, outsider } = await seedCommunity();

    // Lives in Torre Sur, not Torre Norte.
    const rejected = await grantCommittee({}, form({ tenant_id: outsider.tenant.id, property_id: property.id }));
    expect(rejected.error?.code).toBe('NOT_RESIDENT');
    expect(await db.select().from(schema.communityRoles).where(eq(schema.communityRoles.tenantId, outsider.tenant.id))).toEqual([]);

    expect((await grantCommittee({}, form({ tenant_id: residentA.tenant.id, property_id: property.id }))).error).toBeUndefined();
    expect(await committeePropertiesFor(org.id, residentA.profile.id)).toEqual([{ id: property.id, name: 'Torre Norte' }]);

    expect((await portalProfilesFor(org.id, residentA.profile.id)).isCommittee).toBe(true);

    // A role row left over in a property they do not live in grants nothing.
    await db.insert(schema.communityRoles).values({ orgId: org.id, tenantId: residentA.tenant.id, propertyId: otherProperty.id, role: 'committee' });
    expect((await committeePropertiesFor(org.id, residentA.profile.id)).map((p) => p.id)).toEqual([property.id]);

    // Moved out: the committee page finds no property and answers 404.
    await db.update(schema.contracts).set({ status: 'terminated' }).where(eq(schema.contracts.id, residentA.contract.id));
    expect(await committeePropertiesFor(org.id, residentA.profile.id)).toEqual([]);
    expect((await portalProfilesFor(org.id, residentA.profile.id)).isCommittee).toBe(false);
  });

  it('the CHECK constraint refuses any role but committee', async () => {
    const { org, property, residentA } = await seedCommunity();
    await expect(db.insert(schema.communityRoles).values({
      orgId: org.id, tenantId: residentA.tenant.id, propertyId: property.id, role: 'admin' as 'committee',
    })).rejects.toThrow();
  });

  it('committee figures show the active contract per unit and previous holders as one separate debt', async () => {
    const { loadCommitteeReport } = await import('@/lib/community-roles/report');
    const { org, property, residentA } = await seedCommunity();
    const previous = await seedContract(db, org.id, residentA.unit.id, { status: 'terminated', startDate: '2022-01-01', endDate: '2023-12-31' });
    await db.insert(schema.charges).values({
      orgId: org.id, contractId: previous.contract.id, tenantId: previous.tenant.id, period: '2023-12-01', amount: '1000.00', kind: 'rent', description: 'Renta', dueDate: '2023-12-05',
    });
    // A credit on yet another ended contract must not net against that debt.
    const credited = await seedContract(db, org.id, residentA.unit.id, { status: 'terminated', startDate: '2020-01-01', endDate: '2021-12-31' });
    await db.insert(schema.payments).values({
      orgId: org.id, contractId: credited.contract.id, tenantId: credited.tenant.id, amount: '400.00', paidAt: '2021-12-01', status: 'approved',
    });

    const report = await loadCommitteeReport(org.id, property.id, '2026-03', TODAY);
    expect(report.units.find((unit) => unit.unitLabel === 'A-101')).toMatchObject({ balanceCents: 140000, overdueCents: 55000 });
    expect(report.totals).toEqual({ balanceCents: 280000, overdueCents: 110000, unitsInArrears: 2 });
    expect(report.formerOccupantsDebtCents).toBe(100000);
  });

  it('loads every contract of a large property instead of cutting at the page size', async () => {
    const { loadContractBalances, BALANCE_PAGE_SIZE } = await import('@/lib/finance/contract-balances');
    const org = await seedOrg(db);
    const property = await seedProperty(db, org.id);
    const total = BALANCE_PAGE_SIZE + 25;
    const now = new Date();
    const unitRows = Array.from({ length: total }, (_, i) => ({ id: crypto.randomUUID(), orgId: org.id, propertyId: property.id, label: `U-${String(i).padStart(4, '0')}`, createdAt: now, updatedAt: now }));
    const tenantRows = unitRows.map((unit, i) => ({ id: crypto.randomUUID(), orgId: org.id, fullName: `T${i}`, createdAt: now, updatedAt: now }));
    const contractRows = unitRows.map((unit, i) => ({ id: crypto.randomUUID(), orgId: org.id, tenantId: tenantRows[i].id, unitId: unit.id, startDate: '2024-01-01', monthlyRent: '100.00', status: 'active', createdAt: now, updatedAt: now }));
    for (let i = 0; i < total; i += 5) {
      await db.insert(schema.units).values(unitRows.slice(i, i + 5));
      await db.insert(schema.tenants).values(tenantRows.slice(i, i + 5));
      await db.insert(schema.contracts).values(contractRows.slice(i, i + 5));
    }

    const balances = await loadContractBalances(org.id, { propertyId: property.id }, TODAY);
    expect(balances).toHaveLength(total);
    expect(new Set(balances.map((row) => row.contractId)).size).toBe(total);
  });

  it('profile aggregation spans every tenant record of the profile in the org', async () => {
    const { portalProfilesFor } = await import('@/lib/community-roles/queries');
    const { loadContractBalances } = await import('@/lib/finance/contract-balances');
    const { org, property, residentA } = await seedCommunity();
    const second = await seedContract(db, org.id, (await seedUnit(db, org.id, property.id, { label: 'C-303' })).id);
    await db.update(schema.tenants).set({ profileId: residentA.profile.id, isDeveloper: true }).where(eq(schema.tenants.id, second.tenant.id));
    await db.insert(schema.communityRoles).values({ orgId: org.id, tenantId: second.tenant.id, propertyId: property.id, role: 'committee' });

    const profiles = await portalProfilesFor(org.id, residentA.profile.id);
    expect(profiles).toMatchObject({ tenantId: residentA.tenant.id, isDeveloper: true, isCommittee: true });
    expect([...profiles.tenantIds].sort()).toEqual([residentA.tenant.id, second.tenant.id].sort());

    const rows = await loadContractBalances(org.id, { tenantIds: profiles.tenantIds }, TODAY);
    expect(rows.map((row) => row.contractId).sort()).toEqual([residentA.contract.id, second.contract.id].sort());
    expect(await loadContractBalances(org.id, { tenantIds: [] }, TODAY)).toEqual([]);

    const other = await seedCommunity();
    expect(await portalProfilesFor(other.org.id, residentA.profile.id)).toEqual({ tenantId: null, tenantIds: [], isDeveloper: false, isCommittee: false });
  });
});
