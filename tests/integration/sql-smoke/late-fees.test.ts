import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { generateLateFees } from '@/lib/finance/generate-late-fees';
import { getLateFeeSettings } from '@/lib/finance/late-fee-settings';
import { createSmokeDb, seedOrg, seedProfile, seedProperty, seedUnit, seedContract, type SmokeDb } from './setup';

const auth = vi.hoisted(() => ({ ctx: { userId: '', orgId: '', role: 'admin', profile: { id: '' } } }));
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

afterEach(() => {
  vi.unstubAllEnvs();
});

const TODAY = '2026-11-22';
const now = () => new Date();

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

const rateSettings = { enabled: 'true', mode: 'rate', monthly_rate_percent: '2', grace_days: '5', cap_percent: '' };

async function seedOverdueRent(settings: Record<string, string> | null = rateSettings) {
  const org = await seedOrg(db);
  const profile = await seedProfile(db, org.id);
  auth.ctx = { userId: profile.id, orgId: org.id, role: 'admin', profile: { id: profile.id } };
  const property = await seedProperty(db, org.id);
  const unit = await seedUnit(db, org.id, property.id);
  const { contract } = await seedContract(db, org.id, unit.id);
  const [rent] = await db.insert(schema.charges).values({
    id: crypto.randomUUID(), orgId: org.id, contractId: contract.id, tenantId: contract.tenantId,
    period: '2026-10-01', dueDate: '2026-10-10', description: 'Renta 2026-10', amount: '1000.00', createdAt: now(), updatedAt: now(),
  }).returning();
  if (settings) {
    const { saveLateFeeSettings } = await import('@/app/actions/late-fees');
    expect(await saveLateFeeSettings({}, form(settings))).toEqual({ data: undefined });
  }
  return { org, profile, contract, rent };
}

const lateFeesOf = (orgId: string) => db.select().from(schema.charges)
  .where(and(eq(schema.charges.orgId, orgId), eq(schema.charges.kind, 'late_fee')));

describe('late fee settings action (real SQL)', () => {
  it('saves the org policy and clears the field the mode does not use', async () => {
    const { saveLateFeeSettings } = await import('@/app/actions/late-fees');
    const { org } = await seedOverdueRent();

    expect(await getLateFeeSettings(org.id)).toMatchObject({ enabled: true, mode: 'rate', monthlyRatePercent: 2, graceDays: 5, capPercent: null });

    await saveLateFeeSettings({}, form({ enabled: 'true', mode: 'fixed', fixed_amount: '50', monthly_rate_percent: '3', grace_days: '0', cap_percent: '10' }));
    expect(await getLateFeeSettings(org.id)).toMatchObject({ mode: 'fixed', fixedAmount: 50, monthlyRatePercent: null, capPercent: 10 });
  });

  it('rejects a rate mode without a rate', async () => {
    const { saveLateFeeSettings } = await import('@/app/actions/late-fees');
    await seedOverdueRent(null);
    const result = await saveLateFeeSettings({}, form({ ...rateSettings, monthly_rate_percent: '' }));
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });
});

describe('generateLateFees (real SQL)', () => {
  it('charges interest as a separate line, once per charge and period', async () => {
    const { org, rent } = await seedOverdueRent();

    await generateLateFees(TODAY);
    await generateLateFees(TODAY);

    const rows = await lateFeesOf(org.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      lateFeeSourceChargeId: rent.id, lateFeeSeq: 2, amount: '20.00', dueDate: TODAY, period: '2026-11-01',
      description: 'Interés por mora (mes 2): Renta 2026-10',
    });
  });

  it('skips orgs without late fees enabled', async () => {
    const { org } = await seedOverdueRent(null);
    await generateLateFees(TODAY);
    expect(await lateFeesOf(org.id)).toHaveLength(0);
  });
});

describe('waiveLateFee action (real SQL)', () => {
  it('records who, when and why, removes the charge, and the cron does not recreate it', async () => {
    const { waiveLateFee } = await import('@/app/actions/late-fees');
    const { org, profile } = await seedOverdueRent();
    await generateLateFees(TODAY);
    const [fee] = await lateFeesOf(org.id);

    expect(await waiveLateFee({}, form({ charge_id: fee.id, reason: 'Acuerdo de pago' }))).toEqual({ data: undefined });

    const [waiver] = await db.select().from(schema.lateFeeWaivers).where(eq(schema.lateFeeWaivers.orgId, org.id));
    expect(waiver).toMatchObject({ sourceChargeId: fee.lateFeeSourceChargeId, seq: 2, amount: '20.00', reason: 'Acuerdo de pago', waivedBy: profile.id });
    expect(waiver.waivedAt).toBeInstanceOf(Date);
    expect(await lateFeesOf(org.id)).toHaveLength(0);

    await generateLateFees(TODAY);
    expect(await lateFeesOf(org.id)).toHaveLength(0);
  });

  it('denies waiving another org late fee', async () => {
    const { waiveLateFee } = await import('@/app/actions/late-fees');
    const { org } = await seedOverdueRent();
    await generateLateFees(TODAY);
    const [fee] = await lateFeesOf(org.id);

    await seedOverdueRent(null);
    const result = await waiveLateFee({}, form({ charge_id: fee.id, reason: 'Intento ajeno' }));
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(await lateFeesOf(org.id)).toHaveLength(1);
  });

  it('refuses to waive inside a closed period', async () => {
    const { waiveLateFee } = await import('@/app/actions/late-fees');
    const { org } = await seedOverdueRent();
    await generateLateFees(TODAY);
    const [fee] = await lateFeesOf(org.id);
    await db.insert(schema.periodCloses).values({ id: crypto.randomUUID(), orgId: org.id, period: '2026-11' });

    const result = await waiveLateFee({}, form({ charge_id: fee.id, reason: 'Periodo cerrado' }));
    expect(result.error?.code).toBe('PERIOD_CLOSED');
    expect(await lateFeesOf(org.id)).toHaveLength(1);
  });
});

describe('POST /api/cron/late-fees', () => {
  const call = async (authorization?: string) => {
    const { POST } = await import('@/app/api/cron/late-fees/route');
    return POST(new NextRequest('http://localhost/api/cron/late-fees', {
      method: 'POST', headers: authorization ? { authorization } : {},
    }));
  };

  it('returns 401 without a valid secret', async () => {
    vi.stubEnv('CRON_SECRET', 'smoke-secret');
    expect((await call()).status).toBe(401);
    expect((await call('Bearer wrong')).status).toBe(401);
  });

  it('runs the generator with the secret', async () => {
    vi.stubEnv('CRON_SECRET', 'smoke-secret');
    const { org } = await seedOverdueRent();
    const res = await call('Bearer smoke-secret');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok', lateFeesCreated: expect.any(Number) });
    expect(await lateFeesOf(org.id)).toHaveLength(1);
  });
});
