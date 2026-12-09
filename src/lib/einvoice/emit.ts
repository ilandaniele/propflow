import type { EmitEinvoiceInput } from '@/lib/schemas/einvoice';
import { DEFAULT_SERIES, splitIgv, validateCustomerDoc, type CustomerDocError } from './calc';
import {
  normalizeRut, resolveSiiDocType, SII_DOC_CODE, splitIvaClp, validateChileCustomer,
  type ChileCustomerError, type SiiDocType, type TaxTreatment,
} from './chile';
import { storeEinvoiceFiles } from './files';
import { AUTH_FAILED, santiagoDate, type OpenFacturaProvider, type SiiReference } from './openfactura';
import { selectProviderByCountry, type EinvoiceProvider, type EmitStatus } from './providers';
import {
  claimEinvoiceForRetry, findChargeForEinvoice, findCreditNoteOf, findEinvoiceForCreditNote, findEinvoiceForRetry,
  releaseEinvoice, reserveEinvoice, saveEmitResult, type EinvoiceDraft,
} from './queries';
import { isRetryable } from './retry';
import { loadEinvoiceSettings } from './settings';

type CustomerError = CustomerDocError | ChileCustomerError | 'invalid_doc_type';

/** `ok` means the row was saved, not that the provider accepted it: check `status` and `error`. */
export type SentOutcome = { kind: 'ok'; id: string; status: EmitStatus; error: string | null };

/** The provider refused the credentials: nothing was created and the admin must check them. */
export type AuthFailedOutcome = { kind: 'auth_failed' };

export type EmitOutcome =
  | SentOutcome
  | AuthFailedOutcome
  | { kind: 'not_found' }
  | { kind: 'already_emitted' }
  | { kind: 'not_configured' }
  | { kind: 'invalid_customer'; reason: CustomerError };

export type CreditNoteOutcome =
  | SentOutcome
  | AuthFailedOutcome
  | { kind: 'not_found' }
  | { kind: 'not_configured' }
  | { kind: 'not_voidable' }
  | { kind: 'already_voided' }
  | { kind: 'in_progress' };

export type RetryOutcome =
  | SentOutcome
  | AuthFailedOutcome
  | { kind: 'not_found' }
  | { kind: 'not_configured' }
  | { kind: 'not_retryable' }
  | { kind: 'in_progress' };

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

const chargeDescription = (charge: { description: string | null; period: string | null }) =>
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
  return { kind: 'ok', id: reserved.id, status: result.status, error: result.error };
}

interface SiiSend {
  id: string;
  orgId: string;
  docType: SiiDocType;
  customerDocNumber: string | null;
  customerName: string;
  customerDetails: EinvoiceDraft['customerDetails'];
  total: string;
  base: string;
  igv: string;
  description: string;
  issueDate: string;
  reference?: SiiReference;
}

/**
 * Sends a reserved row to OpenFactura and saves what came back. `fresh` rows were reserved by this
 * very request: if the provider refuses the credentials the reservation is dropped so the charge
 * stays free. A retried row is kept (as error) because it may already exist at the provider.
 */
async function sendToSii(provider: OpenFacturaProvider, doc: SiiSend, fresh: boolean): Promise<SentOutcome | AuthFailedOutcome> {
  const { orgId, ...document } = doc;
  const { files, ...result } = await provider.emit({ ...document, customerDetails: doc.customerDetails ?? null });
  if (result.error === AUTH_FAILED && fresh) {
    await releaseEinvoice(doc.id);
    return { kind: 'auth_failed' };
  }
  await saveEmitResult(doc.id, result, await storeEinvoiceFiles(orgId, doc.id, files));
  if (result.error === AUTH_FAILED) return { kind: 'auth_failed' };
  return { kind: 'ok', id: doc.id, status: result.status, error: result.error };
}

async function emitChile(provider: OpenFacturaProvider | null, orgId: string, taxTreatment: TaxTreatment, charge: Charge, input: EmitEinvoiceInput): Promise<EmitOutcome> {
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

  const docType = resolveSiiDocType(input.doc_type, taxTreatment);
  const draft: EinvoiceDraft = {
    ...splitIvaClp(charge.amount, docType),
    orgId,
    chargeId: charge.id,
    docType,
    series: String(SII_DOC_CODE[docType]),
    customerDocType: input.customer_doc_type,
    customerDocNumber: input.customer_doc_type === 'rut' ? normalizeRut(input.customer_doc_number) : null,
    customerName: input.customer_name,
    customerDetails: input.doc_type === 'factura' ? { giro: customer.giro, address: customer.address, comuna: customer.comuna } : null,
    currency: 'CLP',
    provider: provider.name,
    environment: provider.environment,
    issueDate: santiagoDate(new Date()),
  };
  const reserved = await reserveUnique(draft, 'einvoices.charge_id');
  if (!reserved) return { kind: 'already_emitted' };
  return sendToSii(provider, {
    ...draft,
    id: reserved.id,
    docType,
    customerDetails: draft.customerDetails ?? null,
    description: chargeDescription(charge),
    issueDate: draft.issueDate!,
  }, true);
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
    ? emitChile(selected.provider, orgId, settings.sii?.taxTreatment ?? 'exento', charge, input)
    : emitPeru(selected.provider, orgId, charge, input);
}

const VOIDABLE_STATUSES = new Set(['sent', 'accepted']);

type CreditNoteSource = NonNullable<Awaited<ReturnType<typeof findEinvoiceForCreditNote>>>;

function creditNoteDocument(orgId: string, id: string, original: CreditNoteSource): SiiSend {
  return {
    id,
    orgId,
    docType: 'nota_credito',
    customerDocNumber: original.customerDocNumber,
    customerName: original.customerName,
    customerDetails: original.customerDetails,
    total: original.total,
    base: original.base,
    igv: original.igv,
    description: `Anula folio ${original.folio}`,
    issueDate: santiagoDate(new Date()),
    reference: {
      docType: original.docType as SiiReference['docType'],
      folio: original.folio!,
      issueDate: original.issueDate ?? santiagoDate(original.createdAt),
    },
  };
}

export async function createCreditNote(orgId: string, einvoiceId: string): Promise<CreditNoteOutcome> {
  const [settings, original] = await Promise.all([
    loadEinvoiceSettings(orgId),
    findEinvoiceForCreditNote(orgId, einvoiceId),
  ]);
  if (!original) return { kind: 'not_found' };

  const selected = selectProviderByCountry(settings.country, settings.sii);
  if (selected.country !== 'CL') return { kind: 'not_voidable' };
  if (!selected.provider) return { kind: 'not_configured' };
  const provider = selected.provider;
  if (
    original.provider !== 'openfactura'
    || original.environment !== provider.environment
    || original.docType === 'nota_credito'
    || !VOIDABLE_STATUSES.has(original.status)
    || original.folio === null
  ) return { kind: 'not_voidable' };

  // One credit note per document: a failed one is sent again (same id, so the provider recognises it).
  const existing = await findCreditNoteOf(orgId, original.id);
  if (existing) {
    if (VOIDABLE_STATUSES.has(existing.status)) return { kind: 'already_voided' };
    if (!isRetryable(existing)) return { kind: existing.status === 'pending' ? 'in_progress' : 'not_voidable' };
    if (!(await claimEinvoiceForRetry(existing))) return { kind: 'in_progress' };
    const note = creditNoteDocument(orgId, existing.id, original);
    return sendToSii(provider, { ...note, issueDate: existing.issueDate ?? note.issueDate }, false);
  }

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
    provider: provider.name,
    environment: provider.environment,
    issueDate: santiagoDate(new Date()),
  };
  const reserved = await reserveUnique(draft, 'einvoices.references_id');
  if (!reserved) return { kind: 'in_progress' };
  return sendToSii(provider, { ...creditNoteDocument(orgId, reserved.id, original), issueDate: draft.issueDate! }, true);
}

/**
 * Sends an error, rejected or stale pending OpenFactura document again, reusing its row so the id
 * (the Idempotency-Key) is the same: if the first attempt did reach the provider, it answers OF-06
 * and the document is recovered instead of being issued twice.
 */
export async function retryEinvoice(orgId: string, einvoiceId: string): Promise<RetryOutcome> {
  const [settings, row] = await Promise.all([
    loadEinvoiceSettings(orgId),
    findEinvoiceForRetry(orgId, einvoiceId),
  ]);
  if (!row) return { kind: 'not_found' };

  const selected = selectProviderByCountry(settings.country, settings.sii);
  if (selected.country !== 'CL') return { kind: 'not_retryable' };
  if (!selected.provider) return { kind: 'not_configured' };
  const provider = selected.provider;
  // A key for another environment would turn a sandbox document into a real one.
  if (!isRetryable(row) || row.environment !== provider.environment || row.issueDate === null) return { kind: 'not_retryable' };

  const isNote = row.docType === 'nota_credito';
  if (isNote && (row.originalFolio === null || row.originalDocType === null)) return { kind: 'not_retryable' };
  if (!(await claimEinvoiceForRetry(row))) return { kind: 'in_progress' };

  return sendToSii(provider, {
    id: row.id,
    orgId,
    docType: row.docType as SiiDocType,
    customerDocNumber: row.customerDocNumber,
    customerName: row.customerName,
    customerDetails: row.customerDetails,
    total: row.total,
    base: row.base,
    igv: row.igv,
    description: isNote ? `Anula folio ${row.originalFolio}` : chargeDescription({ description: row.chargeDescription, period: row.chargePeriod }),
    issueDate: row.issueDate,
    reference: isNote ? {
      docType: row.originalDocType as SiiReference['docType'],
      folio: row.originalFolio!,
      issueDate: row.originalIssueDate ?? santiagoDate(row.originalCreatedAt!),
    } : undefined,
  }, false);
}
