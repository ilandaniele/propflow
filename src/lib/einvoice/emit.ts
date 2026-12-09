import type { EmitEinvoiceInput } from '@/lib/schemas/einvoice';
import { DEFAULT_SERIES, splitIgv, validateCustomerDoc, type CustomerDocError } from './calc';
import { normalizeRut, SII_DOC_CODE, splitIvaClp, validateChileCustomer, type ChileCustomerError } from './chile';
import { storeEinvoiceFiles } from './files';
import type { OpenFacturaProvider, SiiReference } from './openfactura';
import { selectProviderByCountry, type EinvoiceProvider, type EmitStatus } from './providers';
import {
  findChargeForEinvoice, findEinvoiceForCreditNote, reserveEinvoice, saveEmitResult, type EinvoiceDraft,
} from './queries';
import { loadEinvoiceSettings } from './settings';

type CustomerError = CustomerDocError | ChileCustomerError | 'invalid_doc_type';

export type EmitOutcome =
  | { kind: 'ok'; id: string; status: EmitStatus }
  | { kind: 'not_found' }
  | { kind: 'already_emitted' }
  | { kind: 'not_configured' }
  | { kind: 'invalid_customer'; reason: CustomerError };

export type CreditNoteOutcome =
  | { kind: 'ok'; id: string; status: EmitStatus }
  | { kind: 'not_found' }
  | { kind: 'not_configured' }
  | { kind: 'not_voidable' }
  | { kind: 'already_voided' };

type Charge = NonNullable<Awaited<ReturnType<typeof findChargeForEinvoice>>>;

const isUniqueViolation = (e: unknown, column: string): boolean =>
  e instanceof Error && (e.message.includes(column) || isUniqueViolation(e.cause, column));

async function reserveUnique(draft: EinvoiceDraft, column: string) {
  try {
    return await reserveEinvoice(draft);
  } catch (e) {
    if (isUniqueViolation(e, column)) return null;
    throw e;
  }
}

const chargeDescription = (charge: Charge) =>
  charge.description || ['Alquiler', charge.period].filter(Boolean).join(' ');

async function emitPeru(provider: EinvoiceProvider, orgId: string, charge: Charge, input: EmitEinvoiceInput): Promise<EmitOutcome> {
  if (input.customer_doc_type === 'rut') return { kind: 'invalid_customer', reason: 'invalid_doc_type' };
  const amounts = splitIgv(charge.amount);
  const reason = validateCustomerDoc(input.doc_type, input.customer_doc_type, input.customer_doc_number, Number(amounts.total));
  if (reason) return { kind: 'invalid_customer', reason };

  const draft = {
    ...amounts,
    orgId,
    chargeId: charge.id,
    docType: input.doc_type,
    series: DEFAULT_SERIES[input.doc_type],
    customerDocType: input.customer_doc_type,
    customerDocNumber: input.customer_doc_type === 'none' ? null : input.customer_doc_number,
    customerName: input.customer_name,
    provider: provider.name,
  };
  const reserved = await reserveUnique(draft, 'einvoices.charge_id');
  if (!reserved) return { kind: 'already_emitted' };

  const result = await provider.emit({
    ...draft,
    number: reserved.number,
    description: chargeDescription(charge),
    issueDate: new Date(),
  });
  await saveEmitResult(reserved.id, result);
  return { kind: 'ok', id: reserved.id, status: result.status };
}

async function sendToSii(provider: OpenFacturaProvider, draft: EinvoiceDraft, id: string, description: string, reference?: SiiReference) {
  const { files, ...result } = await provider.emit({
    id,
    docType: draft.docType as keyof typeof SII_DOC_CODE,
    customerDocNumber: draft.customerDocNumber,
    customerName: draft.customerName,
    customerDetails: draft.customerDetails ?? null,
    total: draft.total,
    base: draft.base,
    igv: draft.igv,
    description,
    issueDate: new Date(),
    reference,
  });
  await saveEmitResult(id, result, await storeEinvoiceFiles(draft.orgId, id, files));
  return { kind: 'ok' as const, id, status: result.status };
}

async function emitChile(provider: OpenFacturaProvider | null, orgId: string, charge: Charge, input: EmitEinvoiceInput): Promise<EmitOutcome> {
  if (!provider) return { kind: 'not_configured' };
  if (input.customer_doc_type !== 'rut' && input.customer_doc_type !== 'none') {
    return { kind: 'invalid_customer', reason: 'invalid_doc_type' };
  }
  const customer = {
    customerDocType: input.customer_doc_type,
    customerDocNumber: input.customer_doc_number,
    giro: input.customer_giro,
    address: input.customer_address,
    comuna: input.customer_comuna,
  };
  const reason = validateChileCustomer(input.doc_type, customer);
  if (reason) return { kind: 'invalid_customer', reason };

  const draft: EinvoiceDraft = {
    ...splitIvaClp(charge.amount),
    orgId,
    chargeId: charge.id,
    docType: input.doc_type,
    series: String(SII_DOC_CODE[input.doc_type]),
    customerDocType: input.customer_doc_type,
    customerDocNumber: input.customer_doc_type === 'rut' ? normalizeRut(input.customer_doc_number) : null,
    customerName: input.customer_name,
    customerDetails: input.doc_type === 'factura' ? { giro: customer.giro, address: customer.address, comuna: customer.comuna } : null,
    currency: 'CLP',
    provider: provider.name,
  };
  const reserved = await reserveUnique(draft, 'einvoices.charge_id');
  if (!reserved) return { kind: 'already_emitted' };
  return sendToSii(provider, draft, reserved.id, chargeDescription(charge));
}

export async function emitEinvoice(orgId: string, input: EmitEinvoiceInput): Promise<EmitOutcome> {
  const [settings, charge] = await Promise.all([
    loadEinvoiceSettings(orgId),
    findChargeForEinvoice(orgId, input.charge_id),
  ]);
  if (!charge) return { kind: 'not_found' };
  if (charge.einvoiceId) return { kind: 'already_emitted' };

  const selected = selectProviderByCountry(settings.country, settings.sii);
  return selected.country === 'CL'
    ? emitChile(selected.provider, orgId, charge, input)
    : emitPeru(selected.provider, orgId, charge, input);
}

const VOIDABLE_STATUSES = new Set(['sent', 'accepted']);

export async function createCreditNote(orgId: string, einvoiceId: string): Promise<CreditNoteOutcome> {
  const [settings, original] = await Promise.all([
    loadEinvoiceSettings(orgId),
    findEinvoiceForCreditNote(orgId, einvoiceId),
  ]);
  if (!original) return { kind: 'not_found' };

  const selected = selectProviderByCountry(settings.country, settings.sii);
  if (selected.country !== 'CL') return { kind: 'not_voidable' };
  if (!selected.provider) return { kind: 'not_configured' };
  if (
    original.provider !== 'openfactura'
    || original.docType === 'nota_credito'
    || !VOIDABLE_STATUSES.has(original.status)
    || original.folio === null
  ) return { kind: 'not_voidable' };

  const draft: EinvoiceDraft = {
    total: original.total,
    base: original.base,
    igv: original.igv,
    orgId,
    chargeId: original.chargeId,
    docType: 'nota_credito',
    series: String(SII_DOC_CODE.nota_credito),
    customerDocType: original.customerDocType as EinvoiceDraft['customerDocType'],
    customerDocNumber: original.customerDocNumber,
    customerName: original.customerName,
    customerDetails: original.customerDetails,
    currency: 'CLP',
    referencesId: original.id,
    provider: selected.provider.name,
  };
  const reserved = await reserveUnique(draft, 'einvoices.references_id');
  if (!reserved) return { kind: 'already_voided' };

  const reference: SiiReference = {
    docType: original.docType as SiiReference['docType'],
    folio: original.folio,
    issueDate: original.createdAt,
  };
  return sendToSii(selected.provider, draft, reserved.id, `Anula folio ${original.folio}`, reference);
}
