import { describe, it, expect } from 'vitest';
import { isValidRut, normalizeRut, rutCheckDigit, splitIvaClp, validateChileCustomer } from '@/lib/einvoice/chile';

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
