/**
 * Real-SQL smoke test for building insurance policies: admin-only, org-scoped
 * create/update/archive, optional PDF stored as a property document, expiry
 * counts and the once-per-end-date in-app notice. Auth, rate limiting and R2
 * are mocked; nothing is emailed or sent over WhatsApp.
 */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';
import * as schema from '@/lib/db/schema';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
const auth = vi.hoisted(() => ({ orgId: '', userId: 'user-1', denied: false }));
const storage = vi.hoisted(() => ({ files: new Map<string, Buffer>() }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => {
    if (auth.denied) throw new Error('unauthorized');
    return { userId: auth.userId, orgId: auth.orgId, role: 'admin', staffRole: null, profile: {} };
  }),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), adminAction: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/storage', () => ({
  uploadFile: vi.fn(async (_bucket: string, path: string, bytes: Buffer) => {
    storage.files.set(path, bytes);
  }),
  deleteImage: vi.fn(),
  getSignedUrl: vi.fn(async (_bucket: string, path: string) => `https://r2.test/${path}`),
}));

const PDF = Buffer.from('%PDF-1.7 smoke policy');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 2)]);
const TODAY = '2026-06-01';

let smoke: { db: SmokeDb; close: () => Promise<void> };

beforeAll(async () => {
  smoke = await createSmokeDb();
  dbBox.current = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  auth.denied = false;
});

async function seedOrgWithProperty(name: string) {
  const org = await seedOrg(smoke.db, { name });
  const property = await seedProperty(smoke.db, org.id, { name: `${name} Tower` });
  await seedProfile(smoke.db, org.id, { role: 'admin', email: `${crypto.randomUUID()}@example.test` });
  return { org, property };
}

function form(fields: Record<string, string | File>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.append(key, value);
  return data;
}

function policyFields(propertyId: string, overrides: Record<string, string | File> = {}) {
  return {
    property_id: propertyId,
    insurer: 'Rímac Seguros',
    coverage_type: 'all_risk',
    coverage_description: 'Incendio y terremoto',
    policy_number: `POL-${crypto.randomUUID().slice(0, 8)}`,
    start_date: '2025-07-01',
    end_date: '2026-06-30',
    premium_amount: '1250.5',
    currency: 'PEN',
    ...overrides,
  };
}

async function policiesOf(orgId: string) {
  return smoke.db.select().from(schema.buildingInsurancePolicies).where(eq(schema.buildingInsurancePolicies.orgId, orgId));
}

describe('building insurance actions', () => {
  it('rejects non-admins', async () => {
    const { createInsurancePolicy } = await import('@/app/actions/insurance');
    auth.denied = true;
    const result = await createInsurancePolicy(null, form(policyFields(crypto.randomUUID())));
    expect(result.error?.code).toBe('UNAUTHORIZED');
  });

  it('validates input', async () => {
    const { org, property } = await seedOrgWithProperty('Validation');
    auth.orgId = org.id;
    const { createInsurancePolicy } = await import('@/app/actions/insurance');
    const result = await createInsurancePolicy(null, form(policyFields(property.id, { end_date: '2025-01-01' })));
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('refuses a property from another org', async () => {
    const mine = await seedOrgWithProperty('Mine');
    const theirs = await seedOrgWithProperty('Theirs');
    auth.orgId = mine.org.id;
    const { createInsurancePolicy } = await import('@/app/actions/insurance');
    const result = await createInsurancePolicy(null, form(policyFields(theirs.property.id)));
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(await policiesOf(mine.org.id)).toHaveLength(0);
  });

  it('creates a policy with its PDF stored as a private property document', async () => {
    const { org, property } = await seedOrgWithProperty('Create');
    auth.orgId = org.id;
    const { createInsurancePolicy } = await import('@/app/actions/insurance');
    const result = await createInsurancePolicy(null, form(policyFields(property.id, {
      document: new File([PDF], 'poliza.pdf', { type: 'application/pdf' }),
    })));
    expect(result.error).toBeUndefined();

    const [policy] = await policiesOf(org.id);
    expect(policy).toMatchObject({ propertyId: property.id, premiumAmount: '1250.50', currency: 'PEN', archivedAt: null });
    const [document] = await smoke.db.select().from(schema.documents).where(eq(schema.documents.id, policy.documentId!));
    expect(document).toMatchObject({ orgId: org.id, propertyId: property.id, category: 'insurance', expiresOn: '2026-06-30', visibleToTenant: false });
    expect(storage.files.has(document.storagePath)).toBe(true);
  });

  it('accepts only PDF documents', async () => {
    const { org, property } = await seedOrgWithProperty('Png');
    auth.orgId = org.id;
    const { createInsurancePolicy } = await import('@/app/actions/insurance');
    const result = await createInsurancePolicy(null, form(policyFields(property.id, {
      document: new File([PNG], 'poliza.png', { type: 'image/png' }),
    })));
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(await policiesOf(org.id)).toHaveLength(0);
  });

  it('updates and archives only policies of the caller org', async () => {
    const mine = await seedOrgWithProperty('Owner');
    const theirs = await seedOrgWithProperty('Intruder');
    auth.orgId = mine.org.id;
    const { createInsurancePolicy, updateInsurancePolicy, setInsurancePolicyArchived } = await import('@/app/actions/insurance');
    await createInsurancePolicy(null, form(policyFields(mine.property.id)));
    const [policy] = await policiesOf(mine.org.id);

    auth.orgId = theirs.org.id;
    const foreignUpdate = await updateInsurancePolicy(null, form({ ...policyFields(theirs.property.id), id: policy.id }));
    expect(foreignUpdate.error?.code).toBe('NOT_FOUND');
    const foreignArchive = await setInsurancePolicyArchived(null, form({ id: policy.id, archived: 'true' }));
    expect(foreignArchive.error?.code).toBe('NOT_FOUND');

    auth.orgId = mine.org.id;
    const update = await updateInsurancePolicy(null, form({ ...policyFields(mine.property.id, { insurer: 'Pacífico' }), id: policy.id }));
    expect(update.error).toBeUndefined();
    const archive = await setInsurancePolicyArchived(null, form({ id: policy.id, archived: 'true' }));
    expect(archive.error).toBeUndefined();

    const [stored] = await policiesOf(mine.org.id);
    expect(stored.insurer).toBe('Pacífico');
    expect(stored.archivedAt).not.toBeNull();
  });
});

describe('building insurance expiry', () => {
  async function insertPolicy(orgId: string, propertyId: string, endDate: string, archived = false) {
    const [row] = await smoke.db.insert(schema.buildingInsurancePolicies).values({
      orgId,
      propertyId,
      insurer: 'Mapfre',
      coverageType: 'fire',
      policyNumber: `P-${endDate}`,
      startDate: '2025-01-01',
      endDate,
      premiumAmount: '100.00',
      currency: 'USD',
      archivedAt: archived ? new Date() : null,
    }).returning();
    return row;
  }

  it('counts expired and soon-to-expire active policies per org', async () => {
    const { org, property } = await seedOrgWithProperty('Counts');
    const other = await seedOrgWithProperty('OtherCounts');
    await insertPolicy(org.id, property.id, '2026-05-31');
    await insertPolicy(org.id, property.id, '2026-07-01');
    await insertPolicy(org.id, property.id, '2026-07-02');
    await insertPolicy(org.id, property.id, '2026-05-01', true);
    await insertPolicy(other.org.id, other.property.id, '2026-05-01');

    const { countExpiringPolicies } = await import('@/lib/insurance/queries');
    expect(await countExpiringPolicies(org.id, TODAY)).toEqual({ expired: 1, soon: 1 });
  });

  it('notifies org admins once per end date through the in-app inbox', async () => {
    const { org, property } = await seedOrgWithProperty('Notify');
    const soon = await insertPolicy(org.id, property.id, '2026-06-20');
    await insertPolicy(org.id, property.id, '2026-09-01');
    await insertPolicy(org.id, property.id, '2026-06-10', true);

    const { notifyExpiringPolicies } = await import('@/lib/insurance/reminders');
    const inbox = () => smoke.db.select().from(schema.notificationInbox).where(eq(schema.notificationInbox.orgId, org.id));

    await notifyExpiringPolicies(TODAY);
    const first = await inbox();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ type: 'insurance_expiring', relatedType: 'insurance_policy', relatedId: soon.id });

    await notifyExpiringPolicies(TODAY);
    expect(await inbox()).toHaveLength(1);

    await smoke.db.update(schema.buildingInsurancePolicies)
      .set({ endDate: '2026-06-25' })
      .where(eq(schema.buildingInsurancePolicies.id, soon.id));
    await notifyExpiringPolicies(TODAY);
    expect(await inbox()).toHaveLength(2);
  });
});
