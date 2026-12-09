import { describe, it, expect } from 'vitest';
import { EmitEinvoiceSchema, SiiCredentialsSchema } from '@/lib/schemas/einvoice';

const emit = {
  charge_id: '11111111-1111-4111-8111-111111111111',
  doc_type: 'factura',
  customer_doc_type: 'rut',
  customer_doc_number: '11111111-1',
  customer_name: 'Empresa Ltda',
  customer_giro: 'Comercio',
};

describe('EmitEinvoiceSchema SII limits', () => {
  it('accepts the maximum lengths of the SII fields', () => {
    expect(EmitEinvoiceSchema.safeParse({ ...emit, customer_name: 'N'.repeat(100), customer_giro: 'G'.repeat(40) }).success).toBe(true);
  });

  it('rejects a name over 100 and a giro over 40 instead of truncating them silently', () => {
    expect(EmitEinvoiceSchema.safeParse({ ...emit, customer_name: 'N'.repeat(101) }).success).toBe(false);
    expect(EmitEinvoiceSchema.safeParse({ ...emit, customer_giro: 'G'.repeat(41) }).success).toBe(false);
  });
});

describe('SiiCredentialsSchema tax treatment', () => {
  const credentials = {
    environment: 'sandbox', emisor_rut: '76192083-9', emisor_name: 'Demo SpA', emisor_giro: 'Arriendo',
    emisor_acteco: '681011', emisor_address: 'Av. 1', emisor_comuna: 'Las Condes',
  };

  it('defaults to exento and accepts afecto', () => {
    expect(SiiCredentialsSchema.parse(credentials).tax_treatment).toBe('exento');
    expect(SiiCredentialsSchema.parse({ ...credentials, tax_treatment: 'afecto' }).tax_treatment).toBe('afecto');
    expect(SiiCredentialsSchema.safeParse({ ...credentials, tax_treatment: 'other' }).success).toBe(false);
  });

  it('rejects an all-zero emisor RUT', () => {
    expect(SiiCredentialsSchema.safeParse({ ...credentials, emisor_rut: '0-0' }).success).toBe(false);
  });
});
