import { describe, it, expect, vi, beforeEach } from 'vitest';
import { additionalCharges, chargeConcepts, charges, contracts, properties, servicePayments } from '@/lib/db/schema';
import { createAdditionalCharge } from '@/app/actions/additional-charges';
import { createServicePayment } from '@/app/actions/service-payments';
import { formDataOf } from './manual-charges-test-db';

const ORG_UUID = '550e8400-e29b-41d4-a716-446655440020';
const CONTRACT_UUID = '550e8400-e29b-41d4-a716-446655440021';
const TENANT_UUID = '550e8400-e29b-41d4-a716-446655440022';
const CONCEPT_UUID = '550e8400-e29b-41d4-a716-446655440023';
const PROPERTY_UUID = '550e8400-e29b-41d4-a716-446655440024';
const SERVICE_UUID = '550e8400-e29b-41d4-a716-446655440025';

const fake = await vi.hoisted(async () => (await import('./manual-charges-test-db')).createFakeDb());

const mockState = vi.hoisted(() => ({
  isAdmin: true,
  rateLimitSuccess: true,
  closedPeriod: null as null | { error: { code: string; message: string } },
}));

vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => {
    if (!mockState.isAdmin) throw new Error('UNAUTHORIZED');
    return { userId: 'admin-uuid', orgId: ORG_UUID, role: 'admin', staffRole: null };
  }),
}));
vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn(() => ({ success: mockState.rateLimitSuccess })),
}));
vi.mock('@/lib/activity/record', () => ({ recordActivity: vi.fn() }));
vi.mock('@/lib/log', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), adminAction: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/period-close/guard', () => ({
  closedPeriodError: vi.fn(async () => mockState.closedPeriod),
}));
vi.mock('@/lib/db', () => ({ db: fake.db }));

beforeEach(() => {
  fake.reset();
  mockState.isAdmin = true;
  mockState.rateLimitSuccess = true;
  mockState.closedPeriod = null;
});

describe('createAdditionalCharge', () => {
  const validCharge = {
    contract_id: CONTRACT_UUID,
    concept_id: '',
    description: 'Reposición de llave',
    amount: '45.50',
    period: '2026-11',
    due_date: '2026-11-10',
  };

  beforeEach(() => {
    fake.state.selectRows.set(contracts, [{ tenantId: TENANT_UUID }]);
    fake.state.selectRows.set(chargeConcepts, [{ description: 'Mantenimiento' }]);
  });

  it('rejects callers that are not admins', async () => {
    mockState.isAdmin = false;
    const result = await createAdditionalCharge({}, formDataOf(validCharge));
    expect(result.error?.code).toBe('UNAUTHORIZED');
  });

  it('rejects rate-limited callers', async () => {
    mockState.rateLimitSuccess = false;
    const result = await createAdditionalCharge({}, formDataOf(validCharge));
    expect(result.error?.code).toBe('RATE_LIMITED');
  });

  it('rejects invalid input before touching the database', async () => {
    const result = await createAdditionalCharge({}, formDataOf({ ...validCharge, amount: '-1' }));
    expect(result.error?.code).toBe('VALIDATION_ERROR');
    expect(fake.db.batch).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND for a contract outside the org', async () => {
    fake.state.selectRows.set(contracts, []);
    const result = await createAdditionalCharge({}, formDataOf(validCharge));
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(fake.db.batch).not.toHaveBeenCalled();
  });

  it('returns NOT_FOUND for a concept outside the org', async () => {
    fake.state.selectRows.set(chargeConcepts, []);
    const result = await createAdditionalCharge({}, formDataOf({ ...validCharge, concept_id: CONCEPT_UUID }));
    expect(result.error?.code).toBe('NOT_FOUND');
  });

  it('refuses to write into a closed period', async () => {
    mockState.closedPeriod = { error: { code: 'PERIOD_CLOSED', message: 'closed' } };
    const result = await createAdditionalCharge({}, formDataOf(validCharge));
    expect(result.error?.code).toBe('PERIOD_CLOSED');
    expect(fake.db.batch).not.toHaveBeenCalled();
  });

  it('writes the register row and the statement charge in one batch', async () => {
    const result = await createAdditionalCharge({}, formDataOf(validCharge));
    expect(result.error).toBeUndefined();
    expect(fake.state.batches).toHaveLength(1);
    const [register, charge] = fake.state.batches[0] as Array<{ table: unknown; values: Record<string, unknown> }>;
    expect(register.table).toBe(additionalCharges);
    expect(register.values).toMatchObject({ orgId: ORG_UUID, contractId: CONTRACT_UUID, mes: '11', anio: 2026, amount: '45.50' });
    expect(charge.table).toBe(charges);
    expect(charge.values).toMatchObject({ orgId: ORG_UUID, tenantId: TENANT_UUID, period: '2026-11-01', amount: '45.50', kind: null });
  });

  it('uses the concept description when none is written', async () => {
    await createAdditionalCharge({}, formDataOf({ ...validCharge, concept_id: CONCEPT_UUID, description: '' }));
    const [, charge] = fake.state.batches[0] as Array<{ values: Record<string, unknown> }>;
    expect(charge.values.description).toBe('Mantenimiento');
  });
});

describe('createServicePayment', () => {
  const validPayment = {
    property_id: PROPERTY_UUID,
    service_type: 'luz',
    supply_number: '123456',
    period: '2026-11',
    amount: '180.40',
    paid_on: '2026-11-15',
    tope: '',
  };

  beforeEach(() => {
    fake.state.selectRows.set(properties, [{ id: PROPERTY_UUID }]);
    fake.state.selectRows.set(servicePayments, []);
  });

  it('rejects callers that are not admins', async () => {
    mockState.isAdmin = false;
    const result = await createServicePayment({}, formDataOf(validPayment));
    expect(result.error?.code).toBe('UNAUTHORIZED');
  });

  it('rejects an unknown service type', async () => {
    const result = await createServicePayment({}, formDataOf({ ...validPayment, service_type: 'cable' }));
    expect(result.error?.code).toBe('VALIDATION_ERROR');
  });

  it('returns NOT_FOUND for a property outside the org', async () => {
    fake.state.selectRows.set(properties, []);
    const result = await createServicePayment({}, formDataOf(validPayment));
    expect(result.error?.code).toBe('NOT_FOUND');
    expect(fake.state.inserts).toHaveLength(0);
  });

  it('creates the service row when it does not exist', async () => {
    const result = await createServicePayment({}, formDataOf({ ...validPayment, tope: '200' }));
    expect(result.error).toBeUndefined();
    expect(fake.state.inserts).toHaveLength(1);
    expect(fake.state.inserts[0].values).toMatchObject({
      orgId: ORG_UUID,
      propertyId: PROPERTY_UUID,
      serviceType: 'luz',
      supplyNumber: '123456',
      tope: '200.00',
      monthlyData: { '2026-11': { amount: 180.4, eecc: null, receipt_url: null, paid_on: '2026-11-15' } },
    });
  });

  it('adds the month to an existing service', async () => {
    fake.state.selectRows.set(servicePayments, [{
      id: SERVICE_UUID,
      monthlyData: { '2026-10': { amount: 150, eecc: null, receipt_url: null } },
    }]);
    const result = await createServicePayment({}, formDataOf(validPayment));
    expect(result.error).toBeUndefined();
    expect(fake.state.inserts).toHaveLength(0);
    expect(fake.state.updates).toHaveLength(1);
    const values = fake.state.updates[0].values as { monthlyData: Record<string, unknown>; tope?: string };
    expect(Object.keys(values.monthlyData).sort()).toEqual(['2026-10', '2026-11']);
    expect(values.tope).toBeUndefined();
  });

  it('returns CONFLICT when the month already has an amount', async () => {
    fake.state.selectRows.set(servicePayments, [{
      id: SERVICE_UUID,
      monthlyData: { '2026-11': { amount: 99, eecc: null, receipt_url: null } },
    }]);
    const result = await createServicePayment({}, formDataOf(validPayment));
    expect(result.error?.code).toBe('CONFLICT');
    expect(fake.state.updates).toHaveLength(0);
  });
});
