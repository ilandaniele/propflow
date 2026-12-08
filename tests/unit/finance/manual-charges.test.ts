import { describe, it, expect } from 'vitest';
import { CreateAdditionalChargeSchema, CreateServicePaymentSchema } from '@/lib/schemas/manual-charges';
import { addMonthEntry } from '@/lib/finance/service-payment-entry';
import { buildAdditionalChargeRows } from '@/lib/finance/additional-charge-rows';

const UUID = '11111111-1111-4111-8111-111111111111';

describe('CreateAdditionalChargeSchema', () => {
  const valid = {
    contract_id: UUID,
    concept_id: '',
    description: 'Limpieza',
    amount: '30',
    period: '2026-12',
    due_date: '2026-12-10',
  };

  it('accepts a charge with a description and no concept', () => {
    const parsed = CreateAdditionalChargeSchema.parse(valid);
    expect(parsed).toMatchObject({ amount: 30, period: '2026-12', description: 'Limpieza' });
    expect(parsed.concept_id).toBeUndefined();
  });

  it('accepts a charge with a concept and no description', () => {
    expect(CreateAdditionalChargeSchema.safeParse({ ...valid, concept_id: UUID, description: '' }).success).toBe(true);
  });

  it('requires a concept or a description', () => {
    expect(CreateAdditionalChargeSchema.safeParse({ ...valid, description: '' }).success).toBe(false);
  });

  it.each([
    ['contract_id', 'not-a-uuid'],
    ['amount', '0'],
    ['amount', 'abc'],
    ['period', '2026-13'],
    ['period', '2026-12-01'],
    ['due_date', '10/12/2026'],
  ])('rejects %s = %s', (field, value) => {
    expect(CreateAdditionalChargeSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
});

describe('CreateServicePaymentSchema', () => {
  const valid = {
    property_id: UUID,
    service_type: 'agua',
    supply_number: '',
    period: '2026-12',
    amount: '85.20',
    paid_on: '2026-12-05',
    tope: '',
  };

  it('accepts a payment without supply number or tope', () => {
    const parsed = CreateServicePaymentSchema.parse(valid);
    expect(parsed).toMatchObject({ amount: 85.2, service_type: 'agua' });
    expect(parsed.supply_number).toBeUndefined();
    expect(parsed.tope).toBeUndefined();
  });

  it('parses an optional tope', () => {
    expect(CreateServicePaymentSchema.parse({ ...valid, tope: '120' }).tope).toBe(120);
  });

  it.each([
    ['service_type', 'cable'],
    ['property_id', ''],
    ['amount', '-5'],
    ['period', '12-2026'],
    ['paid_on', ''],
    ['tope', '-1'],
  ])('rejects %s = %s', (field, value) => {
    expect(CreateServicePaymentSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
});

describe('addMonthEntry', () => {
  const payment = { amount: 100, paidOn: '2026-12-05' };

  it('starts the monthly data when there is none', () => {
    expect(addMonthEntry(null, '2026-12', payment)).toEqual({
      status: 'ok',
      monthlyData: { '2026-12': { amount: 100, eecc: null, receipt_url: null, paid_on: '2026-12-05' } },
    });
  });

  it('keeps other months and the receipt of an empty month', () => {
    const outcome = addMonthEntry({
      '2026-11': { amount: 90, eecc: null, receipt_url: null },
      '2026-12': { amount: null, eecc: 'EC-1', receipt_url: 'r2/key' },
    }, '2026-12', payment);
    expect(outcome).toEqual({
      status: 'ok',
      monthlyData: {
        '2026-11': { amount: 90, eecc: null, receipt_url: null },
        '2026-12': { amount: 100, eecc: 'EC-1', receipt_url: 'r2/key', paid_on: '2026-12-05' },
      },
    });
  });

  it('refuses to overwrite a month that already has an amount', () => {
    expect(addMonthEntry({ '2026-12': { amount: 0, eecc: null, receipt_url: null } }, '2026-12', payment))
      .toEqual({ status: 'conflict' });
  });
});

describe('buildAdditionalChargeRows', () => {
  it('maps the period to the register month and the statement period start', () => {
    const rows = buildAdditionalChargeRows({
      orgId: 'org',
      contractId: 'contract',
      tenantId: 'tenant',
      conceptId: null,
      description: 'Limpieza',
      amount: 30,
      period: '2026-02',
      dueDate: '2026-02-10',
    });
    expect(rows.additionalCharge).toEqual({
      orgId: 'org', contractId: 'contract', conceptId: null, mes: '02', anio: 2026, amount: '30.00', description: 'Limpieza',
    });
    expect(rows.charge).toEqual({
      orgId: 'org', contractId: 'contract', tenantId: 'tenant', period: '2026-02-01',
      description: 'Limpieza', amount: '30.00', dueDate: '2026-02-10', kind: null,
    });
  });
});
