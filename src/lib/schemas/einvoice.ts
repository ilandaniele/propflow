import { z } from 'zod';
import { CUSTOMER_DOC_TYPES, DOC_TYPES } from '@/lib/einvoice/calc';
import { isValidRut, normalizeRut, TAX_TREATMENTS } from '@/lib/einvoice/chile';
import { OPENFACTURA_BASE_URL } from '@/lib/einvoice/openfactura';
import { COUNTRIES } from '@/lib/einvoice/providers';

// Maximum lengths of the SII receptor fields (RznSocRecep 100, GiroRecep 40, DirRecep 70, CmnaRecep 20).
const optionalText = (max: number) => z.string().trim().max(max).optional().default('');

export const EmitEinvoiceSchema = z.object({
  charge_id: z.string().guid(),
  doc_type: z.enum(DOC_TYPES),
  customer_doc_type: z.enum([...CUSTOMER_DOC_TYPES, 'rut']),
  customer_doc_number: z.string().trim().regex(/^[\dkK.-]{0,12}$/).optional().default(''),
  customer_name: z.string().trim().min(1).max(100),
  customer_giro: optionalText(40),
  customer_address: optionalText(70),
  customer_comuna: optionalText(20),
});

export type EmitEinvoiceInput = z.infer<typeof EmitEinvoiceSchema>;

export const CreditNoteSchema = z.object({ einvoice_id: z.string().guid() });
export const RetryEinvoiceSchema = CreditNoteSchema;

const requiredText = (max: number) => z.string().trim().min(1).max(max);

export const SiiCredentialsSchema = z.object({
  api_key: z.string().trim().max(200).optional().default(''),
  environment: z.enum(Object.keys(OPENFACTURA_BASE_URL) as [keyof typeof OPENFACTURA_BASE_URL]),
  tax_treatment: z.enum(TAX_TREATMENTS).optional().default('exento'),
  emisor_rut: z.string().trim().refine(isValidRut).transform((rut) => normalizeRut(rut)!),
  emisor_name: requiredText(100),
  emisor_giro: requiredText(80),
  emisor_acteco: z.string().trim().regex(/^\d{6}$/),
  emisor_address: requiredText(70),
  emisor_comuna: requiredText(20),
  emisor_sucursal: z.string().trim().regex(/^\d{0,9}$/).optional().default(''),
});

export const EinvoiceSettingsSchema = z.object({ country: z.enum(COUNTRIES) });
