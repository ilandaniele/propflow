import { describe, it, expect } from 'vitest';
import { ArchivePolicySchema, CreatePolicySchema, UpdatePolicySchema } from '@/lib/insurance/schemas';
import { MAX_DOCUMENT_BYTES } from '@/lib/documents/types';

const PROPERTY_ID = '11111111-1111-4111-8111-111111111111';
const base = {
  property_id: PROPERTY_ID,
  insurer: ' Rímac ',
  coverage_type: 'all_risk',
  coverage_description: '',
  policy_number: ' POL-123 ',
  start_date: '2026-01-01',
  end_date: '2026-12-31',
  premium_amount: '1250.50',
  currency: 'PEN',
  document: new File([], ''),
};

describe('CreatePolicySchema', () => {
  it('trims text, coerces the premium and drops empty optionals', () => {
    const parsed = CreatePolicySchema.parse(base);
    expect(parsed).toMatchObject({ insurer: 'Rímac', policy_number: 'POL-123', premium_amount: 1250.5 });
    expect(parsed.coverage_description).toBeUndefined();
    expect(parsed.document).toBeUndefined();
  });

  it('rejects an end date before the start date', () => {
    const result = CreatePolicySchema.safeParse({ ...base, end_date: '2025-12-31' });
    expect(result.success).toBe(false);
    expect(result.error?.flatten().fieldErrors.end_date).toBeDefined();
  });

  it('accepts a one-day policy', () => {
    expect(CreatePolicySchema.safeParse({ ...base, end_date: base.start_date }).success).toBe(true);
  });

  it.each([
    ['premium_amount', '0'],
    ['premium_amount', '10.123'],
    ['currency', 'CLP'],
    ['coverage_type', 'flood'],
    ['start_date', '2026-02-30'],
    ['property_id', 'not-a-uuid'],
    ['insurer', '   '],
  ])('rejects invalid %s = %s', (field, value) => {
    expect(CreatePolicySchema.safeParse({ ...base, [field]: value }).success).toBe(false);
  });

  it('rejects documents over the size cap', () => {
    const big = new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], 'poliza.pdf');
    expect(CreatePolicySchema.safeParse({ ...base, document: big }).success).toBe(false);
  });
});

describe('UpdatePolicySchema', () => {
  it('requires a policy id', () => {
    expect(UpdatePolicySchema.safeParse(base).success).toBe(false);
    expect(UpdatePolicySchema.safeParse({ ...base, id: PROPERTY_ID }).success).toBe(true);
  });
});

describe('ArchivePolicySchema', () => {
  it('parses the archived flag', () => {
    expect(ArchivePolicySchema.parse({ id: PROPERTY_ID, archived: 'true' }).archived).toBe(true);
    expect(ArchivePolicySchema.parse({ id: PROPERTY_ID, archived: 'false' }).archived).toBe(false);
    expect(ArchivePolicySchema.safeParse({ id: PROPERTY_ID, archived: 'yes' }).success).toBe(false);
  });
});
