import { describe, expect, it } from 'vitest';
import {
  AdditionalChargeRowSchema,
  decideAdditionalCharges,
} from '@/lib/bulk-import/entities/additional-charges';

const refs = {
  contractsByCode: new Map([['ctr-001', 'contract-1']]),
  contractsByEmail: new Map([['ana@example.com', 'contract-2']]),
  existingCharges: new Map([['contract-1|2026|3|limpieza', 'charge-1']]),
};

const parse = (row: Record<string, string>) => AdditionalChargeRowSchema.parse(row);

describe('additional charges import', () => {
  it('requires a contract code or tenant email, a valid month and a positive amount', () => {
    const base = { year: '2026', month: '3', amount: '10' };
    expect(AdditionalChargeRowSchema.safeParse(base).success).toBe(false);
    expect(AdditionalChargeRowSchema.safeParse({ ...base, contract_code: 'X', month: '13' }).success).toBe(false);
    expect(AdditionalChargeRowSchema.safeParse({ ...base, contract_code: 'X', amount: '0' }).success).toBe(false);
    expect(parse({ ...base, contract_code: 'X' }).amount).toBe('10.00');
  });

  it('updates the charge with the same contract, period and description', () => {
    const [decision] = decideAdditionalCharges(
      [parse({ contract_code: 'CTR-001', year: '2026', month: '3', amount: '150', description: 'Limpieza' })],
      refs,
    );
    expect(decision).toMatchObject({ id: 'charge-1', action: 'update', values: { contractId: 'contract-1', mes: '03', anio: 2026 } });
  });

  it('resolves the active contract by tenant email', () => {
    const [decision] = decideAdditionalCharges(
      [parse({ tenant_email: 'Ana@Example.com', year: '2026', month: '4', amount: '20' })],
      refs,
    );
    expect(decision).toMatchObject({ action: 'create', values: { contractId: 'contract-2', mes: '04' } });
  });

  it('flags an unknown contract', () => {
    const [decision] = decideAdditionalCharges([parse({ contract_code: 'nope', year: '2026', month: '4', amount: '20' })], refs);
    expect(decision).toEqual({ issues: [{ field: 'contract_code', code: 'not_found' }] });
  });
});
