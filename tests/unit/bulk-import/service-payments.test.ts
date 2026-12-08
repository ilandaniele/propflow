import { describe, expect, it } from 'vitest';
import {
  ServicePaymentRowSchema,
  decideServicePayments,
} from '@/lib/bulk-import/entities/service-payments';

const existingData = { '2026-01': { amount: 100, eecc: 'E-1', receipt_url: 'r.pdf' } };
const refs = {
  propertyIds: new Map([['casa a', 'prop-1']]),
  existingServices: new Map([['prop-1|luz|123', { id: 'svc-1', monthlyData: existingData }]]),
};

const parse = (row: Record<string, string>) => ServicePaymentRowSchema.parse(row);

describe('service payments import', () => {
  it('validates the service type and the YYYY-MM month', () => {
    const base = { property_name: 'Casa A', service_type: 'LUZ', month: '2026-03', amount: '10' };
    expect(parse(base).service_type).toBe('luz');
    expect(ServicePaymentRowSchema.safeParse({ ...base, service_type: 'cable' }).success).toBe(false);
    expect(ServicePaymentRowSchema.safeParse({ ...base, month: '2026-13' }).success).toBe(false);
  });

  it('merges months into the existing service and keeps receipt data', () => {
    const decisions = decideServicePayments([
      parse({ property_name: 'Casa A', service_type: 'luz', supply_number: '123', month: '2026-01', amount: '120' }),
      parse({ property_name: 'Casa A', service_type: 'luz', supply_number: '123', month: '2026-02', amount: '90', tope: '300' }),
    ], refs);

    expect(decisions.map((decision) => 'id' in decision && decision.id)).toEqual(['svc-1', 'svc-1']);
    expect(decisions[1]).toMatchObject({
      action: 'update',
      values: {
        tope: '300.00',
        monthlyData: {
          '2026-01': { amount: 120, eecc: 'E-1', receipt_url: 'r.pdf' },
          '2026-02': { amount: 90, eecc: null, receipt_url: null },
        },
      },
    });
    expect(existingData['2026-01'].amount).toBe(100);
  });

  it('groups rows of a new service under one record and keys duplicates by month', () => {
    const row = parse({ property_name: 'Casa A', service_type: 'agua', month: '2026-03', amount: '50' });
    const [first, second] = decideServicePayments([row, { ...row, amount: '60.00' }], refs);
    expect(first).toMatchObject({ action: 'create' });
    expect('key' in first && 'key' in second && first.key === second.key).toBe(true);
    expect('id' in first && 'id' in second && first.id === second.id).toBe(true);
    expect('values' in first && first.values.monthlyData).toEqual({ '2026-03': { amount: 50, eecc: null, receipt_url: null } });
  });

  it('flags an unknown property', () => {
    const [decision] = decideServicePayments(
      [parse({ property_name: 'Otra', service_type: 'gas', month: '2026-03', amount: '5' })],
      refs,
    );
    expect(decision).toEqual({ issues: [{ field: 'property_name', code: 'not_found' }] });
  });
});
