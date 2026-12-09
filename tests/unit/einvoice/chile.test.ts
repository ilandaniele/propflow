import { describe, it, expect } from 'vitest';
import { isExemptDocType, isValidRut, normalizeRut, resolveSiiDocType, rutCheckDigit, splitIvaClp, validateChileCustomer } from '@/lib/einvoice/chile';

describe('RUT módulo 11', () => {
  it.each([
    ['76192083', '9'],
    ['11111111', '1'],
    ['12345678', '5'],
    ['66666666', '6'],
    ['10000013', 'K'],
    ['10000004', '0'],
  ])('check digit of %s is %s', (body, dv) => {
    expect(rutCheckDigit(body)).toBe(dv);
  });

  it('accepts dotted, lowercase-k and plain formats', () => {
    expect(isValidRut('76.192.083-9')).toBe(true);
    expect(isValidRut('761920839')).toBe(true);
    expect(isValidRut('10.000.013-k')).toBe(true);
    expect(isValidRut('7.654.321-6')).toBe(true);
  });

  it('rejects a wrong check digit and malformed input', () => {
    expect(isValidRut('76.192.083-8')).toBe(false);
    expect(isValidRut('')).toBe(false);
    expect(isValidRut('123-4')).toBe(false);
    expect(isValidRut('abcdefgh-9')).toBe(false);
  });

  it('normalizes to body-DV without dots, uppercase K', () => {
    expect(normalizeRut(' 76.192.083-9 ')).toBe('76192083-9');
    expect(normalizeRut('10000013k')).toBe('10000013-K');
    expect(normalizeRut('nope')).toBeNull();
  });
});

describe('splitIvaClp', () => {
  it('splits gross pesos into integer net and IVA that add up to the total', () => {
    expect(splitIvaClp(119000)).toEqual({ total: '119000', base: '100000', igv: '19000' });
    expect(splitIvaClp('450000')).toEqual({ total: '450000', base: '378151', igv: '71849' });
  });

  it('rounds decimal input to whole pesos', () => {
    const { total, base, igv } = splitIvaClp('1000.6');
    expect(total).toBe('1001');
    expect(Number(base) + Number(igv)).toBe(1001);
    expect(`${base}${igv}`).not.toContain('.');
  });
});

describe('splitIvaClp by document type', () => {
  it('splits a factura (33) and a nota de crédito (61) from the net, so IVA is 19% of the net', () => {
    // 650000 / 1.19 = 546218.49: net 546218, IVA round(546218 * 0.19) = 103781, total 649999.
    expect(splitIvaClp(650000, 'factura')).toEqual({ total: '649999', base: '546218', igv: '103781' });
    expect(splitIvaClp(650000, 'nota_credito')).toEqual({ total: '649999', base: '546218', igv: '103781' });
    expect(splitIvaClp(119000, 'factura')).toEqual({ total: '119000', base: '100000', igv: '19000' });
  });

  it('always satisfies total = net + IVA with IVA = round(net * 19%) for a factura', () => {
    for (const amount of [1, 99, 1000, 123457, 450000, 650000, 987654, 3333333]) {
      const { total, base, igv } = splitIvaClp(amount, 'factura');
      expect(Number(base) + Number(igv)).toBe(Number(total));
      expect(Number(igv)).toBe(Math.round(Number(base) * 0.19));
      expect(Math.abs(Number(total) - amount)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves the boleta (39) split unchanged, matching the charge exactly', () => {
    expect(splitIvaClp(650000, 'boleta')).toEqual({ total: '650000', base: '546218', igv: '103782' });
    expect(splitIvaClp(650000)).toEqual(splitIvaClp(650000, 'boleta'));
  });

  it('puts the whole amount in the exempt column for exempt documents', () => {
    expect(splitIvaClp(650000, 'boleta_exenta')).toEqual({ total: '650000', base: '0', igv: '0' });
    expect(splitIvaClp(650000, 'factura_exenta')).toEqual({ total: '650000', base: '0', igv: '0' });
  });
});

describe('resolveSiiDocType', () => {
  it('uses the exempt documents by default tax treatment and the taxable ones for afecto', () => {
    expect(resolveSiiDocType('boleta', 'exento')).toBe('boleta_exenta');
    expect(resolveSiiDocType('factura', 'exento')).toBe('factura_exenta');
    expect(resolveSiiDocType('boleta', 'afecto')).toBe('boleta');
    expect(resolveSiiDocType('factura', 'afecto')).toBe('factura');
  });

  it('flags only the exempt types', () => {
    expect(['boleta_exenta', 'factura_exenta'].every((t) => isExemptDocType(t as never))).toBe(true);
    expect(['boleta', 'factura', 'nota_credito'].some((t) => isExemptDocType(t as never))).toBe(false);
  });
});

describe('RUT with an all-zero body', () => {
  it('is rejected even when the check digit matches', () => {
    expect(isValidRut('0-0')).toBe(false);
    expect(isValidRut('00000000-0')).toBe(false);
    expect(isValidRut('0000000-0')).toBe(false);
  });
});

describe('validateChileCustomer', () => {
  const details = { giro: 'Comercio', address: 'Av. Siempre Viva 742', comuna: 'Providencia' };
  const blank = { customerDocNumber: '', giro: '', address: '', comuna: '' };

  it('allows an anonymous boleta', () => {
    expect(validateChileCustomer('boleta', { ...blank, customerDocType: 'none' })).toBeNull();
  });

  it('requires a valid RUT and details for a factura', () => {
    expect(validateChileCustomer('factura', { ...blank, ...details, customerDocType: 'none' })).toBe('rut_required');
    expect(validateChileCustomer('factura', { ...details, customerDocType: 'rut', customerDocNumber: '76192083-8' })).toBe('invalid_rut');
    expect(validateChileCustomer('factura', { ...blank, customerDocType: 'rut', customerDocNumber: '76192083-9' })).toBe('details_required');
    expect(validateChileCustomer('factura', { ...details, customerDocType: 'rut', customerDocNumber: '76192083-9' })).toBeNull();
  });

  it('rejects an invalid RUT on a boleta', () => {
    expect(validateChileCustomer('boleta', { ...blank, customerDocType: 'rut', customerDocNumber: '12345678-9' })).toBe('invalid_rut');
  });
});
