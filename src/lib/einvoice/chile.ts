import type { Amounts, DocType } from './calc';

export const IVA_RATE_CL = 0.19;
export const GENERIC_RUT = '66666666-6';

export const SII_DOC_CODE = { boleta: 39, factura: 33, nota_credito: 61 } as const;
export type SiiDocType = keyof typeof SII_DOC_CODE;

export function splitIvaClp(total: number | string): Amounts {
  const totalPesos = Math.round(Number(total));
  const basePesos = Math.round(totalPesos / (1 + IVA_RATE_CL));
  return { total: String(totalPesos), base: String(basePesos), igv: String(totalPesos - basePesos) };
}

export function normalizeRut(rut: string): string | null {
  const clean = rut.replace(/[.\s-]/g, '').toUpperCase();
  if (!/^\d{7,8}[\dK]$/.test(clean)) return null;
  return `${clean.slice(0, -1)}-${clean.slice(-1)}`;
}

export function rutCheckDigit(body: string): string {
  let sum = 0;
  let factor = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const digit = 11 - (sum % 11);
  if (digit === 11) return '0';
  if (digit === 10) return 'K';
  return String(digit);
}

export function isValidRut(rut: string): boolean {
  const normalized = normalizeRut(rut);
  if (!normalized) return false;
  const [body, check] = normalized.split('-');
  return rutCheckDigit(body) === check;
}

export type ChileCustomerError = 'invalid_rut' | 'rut_required' | 'details_required';

export interface ChileCustomerInput {
  customerDocType: 'rut' | 'none';
  customerDocNumber: string;
  giro: string;
  address: string;
  comuna: string;
}

export function validateChileCustomer(docType: DocType, input: ChileCustomerInput): ChileCustomerError | null {
  if (docType === 'factura' && input.customerDocType !== 'rut') return 'rut_required';
  if (input.customerDocType === 'rut' && !isValidRut(input.customerDocNumber)) return 'invalid_rut';
  if (docType === 'factura' && (!input.giro || !input.address || !input.comuna)) return 'details_required';
  return null;
}
