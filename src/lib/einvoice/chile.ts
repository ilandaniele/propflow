import type { Amounts, DocType } from './calc';

export const IVA_RATE_CL = 0.19;
export const GENERIC_RUT = '66666666-6';

export const SII_DOC_CODE = {
  boleta: 39,
  factura: 33,
  boleta_exenta: 41,
  factura_exenta: 34,
  nota_credito: 61,
} as const;
export type SiiDocType = keyof typeof SII_DOC_CODE;

/** Residential rent and gastos comunes are usually VAT exempt, so exento is the safe default. */
export const TAX_TREATMENTS = ['exento', 'afecto'] as const;
export type TaxTreatment = (typeof TAX_TREATMENTS)[number];

const EXEMPT_DOC_TYPE: Record<DocType, SiiDocType> = { boleta: 'boleta_exenta', factura: 'factura_exenta' };

export function resolveSiiDocType(docType: DocType, treatment: TaxTreatment): SiiDocType {
  return treatment === 'exento' ? EXEMPT_DOC_TYPE[docType] : docType;
}

export const isExemptDocType = (docType: string): boolean => docType === 'boleta_exenta' || docType === 'factura_exenta';

/** The user-facing document kind (boleta or factura) behind a SII document type, null for credit notes. */
export function customerDocKind(docType: SiiDocType): DocType | null {
  if (docType === 'nota_credito') return null;
  return docType.startsWith('boleta') ? 'boleta' : 'factura';
}

/**
 * Splits a charge into SII amounts. Exempt documents carry no VAT (the whole amount is MntExe).
 * A boleta is gross: net = round(total / 1.19) and IVA = total - net. A factura must satisfy
 * SII's own checks (IVA = round(net * 19%) and total = net + IVA), so it is computed from the net
 * and its total can differ from the charge by 1 peso (650000 becomes 649999).
 */
export function splitIvaClp(total: number | string, docType: SiiDocType = 'boleta'): Amounts {
  const totalPesos = Math.round(Number(total));
  if (isExemptDocType(docType)) return { total: String(totalPesos), base: '0', igv: '0' };
  if (docType === 'boleta') {
    const basePesos = Math.round(totalPesos / (1 + IVA_RATE_CL));
    return { total: String(totalPesos), base: String(basePesos), igv: String(totalPesos - basePesos) };
  }
  const net = Math.round((totalPesos * 100) / 119);
  const iva = Math.round((net * 19) / 100);
  return { total: String(net + iva), base: String(net), igv: String(iva) };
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
  if (/^0+$/.test(body)) return false;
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
