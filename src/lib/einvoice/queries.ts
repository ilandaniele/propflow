import { and, desc, eq, isNotNull, isNull, lt, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { db } from '@/lib/db';
import { charges, einvoiceSeries, einvoices, tenants } from '@/lib/db/schema';
import type { EinvoiceCustomerDetails } from '@/lib/db/schema/einvoices';
import type { Amounts, CustomerDocType, DocType } from './calc';
import type { SiiDocType } from './chile';
import type { EmitResult, EmitStatus, ProviderName } from './providers';
import { STATUS_MAX_ATTEMPTS } from './retry';

export const EINVOICE_PAGE_SIZE = 50;
const EMITTABLE_CHARGES_LIMIT = 100;

/** The document that currently occupies a charge: not a credit note and not voided (mirrors einvoices_charge_uniq). */
const activeDocumentOf = (chargeId: typeof charges.id) =>
  and(eq(einvoices.chargeId, chargeId), ne(einvoices.docType, 'nota_credito'), isNull(einvoices.voidedAt));

export async function listEinvoices(orgId: string, page: number) {
  const rows = await db.select({
    id: einvoices.id,
    docType: einvoices.docType,
    series: einvoices.series,
    number: einvoices.number,
    customerName: einvoices.customerName,
    customerDocNumber: einvoices.customerDocNumber,
    total: einvoices.total,
    igv: einvoices.igv,
    currency: einvoices.currency,
    folio: einvoices.folio,
    provider: einvoices.provider,
    status: einvoices.status,
    pdfUrl: einvoices.pdfUrl,
    pdfKey: einvoices.pdfKey,
    xmlKey: einvoices.xmlKey,
    providerToken: einvoices.providerToken,
    error: einvoices.error,
    createdAt: einvoices.createdAt,
    updatedAt: einvoices.updatedAt,
    // Only a credit note that went out voids the document: a failed one can be retried.
    voided: sql<boolean>`EXISTS (SELECT 1 FROM einvoices nc WHERE nc.org_id = "einvoices"."org_id" AND nc.references_id = "einvoices"."id" AND nc.status IN ('sent','accepted'))`.mapWith(Boolean),
  })
    .from(einvoices)
    .where(eq(einvoices.orgId, orgId))
    .orderBy(desc(einvoices.createdAt), desc(einvoices.id))
    .limit(EINVOICE_PAGE_SIZE + 1)
    .offset((page - 1) * EINVOICE_PAGE_SIZE);
  return { items: rows.slice(0, EINVOICE_PAGE_SIZE), hasMore: rows.length > EINVOICE_PAGE_SIZE };
}

export function listEmittableCharges(orgId: string) {
  return db.select({
    id: charges.id,
    amount: charges.amount,
    period: charges.period,
    description: charges.description,
    tenantName: tenants.fullName,
    tenantDni: tenants.dni,
  })
    .from(charges)
    .innerJoin(tenants, eq(tenants.id, charges.tenantId))
    .leftJoin(einvoices, activeDocumentOf(charges.id))
    .where(and(eq(charges.orgId, orgId), isNull(einvoices.id)))
    .orderBy(desc(charges.dueDate), desc(charges.createdAt))
    .limit(EMITTABLE_CHARGES_LIMIT);
}

export async function findChargeForEinvoice(orgId: string, chargeId: string) {
  const [row] = await db.select({
    id: charges.id,
    amount: charges.amount,
    period: charges.period,
    description: charges.description,
    einvoiceId: einvoices.id,
  })
    .from(charges)
    .leftJoin(einvoices, activeDocumentOf(charges.id))
    .where(and(eq(charges.id, chargeId), eq(charges.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export interface EinvoiceDraft extends Amounts {
  orgId: string;
  chargeId: string;
  docType: DocType | SiiDocType;
  series: string;
  customerDocType: CustomerDocType | 'rut';
  customerDocNumber: string | null;
  customerName: string;
  customerDetails?: EinvoiceCustomerDetails | null;
  currency?: string;
  referencesId?: string;
  provider: ProviderName;
  environment?: string | null;
  issueDate?: string | null;
}

export async function reserveEinvoice(draft: EinvoiceDraft): Promise<{ id: string; number: number }> {
  const seriesKey = and(
    eq(einvoiceSeries.orgId, draft.orgId),
    eq(einvoiceSeries.docType, draft.docType),
    eq(einvoiceSeries.series, draft.series),
  );
  const [, , inserted] = await db.batch([
    db.insert(einvoiceSeries)
      .values({ orgId: draft.orgId, docType: draft.docType, series: draft.series })
      .onConflictDoNothing(),
    db.update(einvoiceSeries)
      .set({ nextNumber: sql`${einvoiceSeries.nextNumber} + 1` })
      .where(seriesKey),
    db.insert(einvoices)
      .values({
        ...draft,
        number: sql`(SELECT ${einvoiceSeries.nextNumber} - 1 FROM ${einvoiceSeries} WHERE ${seriesKey})`,
      })
      .returning({ id: einvoices.id, number: einvoices.number }),
  ]);
  return inserted[0];
}

const VOIDING_STATUSES = ['sent', 'accepted'];

export async function saveEmitResult(id: string, result: Omit<EmitResult, 'files'>, keys: { pdfKey?: string; xmlKey?: string } = {}) {
  const { status, providerResponse, pdfUrl, error, providerToken, folio } = result;
  const now = new Date();
  const save = db.update(einvoices)
    .set({ status, providerResponse, pdfUrl, error, providerToken, folio, ...keys, updatedAt: now })
    .where(eq(einvoices.id, id));
  if (!VOIDING_STATUSES.includes(status)) {
    await save;
    return;
  }
  // A credit note that went out voids its original in the same batch, which frees the charge for a new document.
  await db.batch([
    save,
    db.update(einvoices)
      .set({ voidedAt: now })
      .where(eq(einvoices.id, sql`(SELECT references_id FROM einvoices WHERE id = ${id})`)),
  ]);
}

/** Drops a reservation whose document was never created (bad credentials), so the charge is free again. */
export async function releaseEinvoice(id: string) {
  await db.delete(einvoices).where(and(eq(einvoices.id, id), eq(einvoices.status, 'pending')));
}

export async function findEinvoiceForCreditNote(orgId: string, id: string) {
  const [row] = await db.select({
    id: einvoices.id,
    chargeId: einvoices.chargeId,
    docType: einvoices.docType,
    customerDocType: einvoices.customerDocType,
    customerDocNumber: einvoices.customerDocNumber,
    customerName: einvoices.customerName,
    customerDetails: einvoices.customerDetails,
    total: einvoices.total,
    base: einvoices.base,
    igv: einvoices.igv,
    provider: einvoices.provider,
    environment: einvoices.environment,
    status: einvoices.status,
    folio: einvoices.folio,
    issueDate: einvoices.issueDate,
    createdAt: einvoices.createdAt,
  })
    .from(einvoices)
    .where(and(eq(einvoices.id, id), eq(einvoices.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export async function findCreditNoteOf(orgId: string, originalId: string) {
  const [row] = await db.select({
    id: einvoices.id,
    provider: einvoices.provider,
    status: einvoices.status,
    providerToken: einvoices.providerToken,
    issueDate: einvoices.issueDate,
    updatedAt: einvoices.updatedAt,
  })
    .from(einvoices)
    .where(and(eq(einvoices.orgId, orgId), eq(einvoices.referencesId, originalId)))
    .limit(1);
  return row ?? null;
}

/** Everything needed to send an existing document again, including the one a credit note voids. */
export async function findEinvoiceForRetry(orgId: string, id: string) {
  const original = alias(einvoices, 'original');
  const [row] = await db.select({
    id: einvoices.id,
    docType: einvoices.docType,
    customerDocNumber: einvoices.customerDocNumber,
    customerName: einvoices.customerName,
    customerDetails: einvoices.customerDetails,
    total: einvoices.total,
    base: einvoices.base,
    igv: einvoices.igv,
    provider: einvoices.provider,
    environment: einvoices.environment,
    status: einvoices.status,
    providerToken: einvoices.providerToken,
    issueDate: einvoices.issueDate,
    createdAt: einvoices.createdAt,
    updatedAt: einvoices.updatedAt,
    chargeDescription: charges.description,
    chargePeriod: charges.period,
    originalDocType: original.docType,
    originalFolio: original.folio,
    originalIssueDate: original.issueDate,
    originalCreatedAt: original.createdAt,
  })
    .from(einvoices)
    .innerJoin(charges, eq(charges.id, einvoices.chargeId))
    .leftJoin(original, eq(original.id, einvoices.referencesId))
    .where(and(eq(einvoices.id, id), eq(einvoices.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

/**
 * Takes a retryable row back to pending. Guarded on its current status and updatedAt so that two
 * concurrent retries (double click, two tabs) cannot both send it.
 */
export async function claimEinvoiceForRetry(row: { id: string; status: string; updatedAt: Date }): Promise<boolean> {
  const claimed = await db.update(einvoices)
    .set({ status: 'pending', error: null, updatedAt: new Date() })
    .where(and(eq(einvoices.id, row.id), eq(einvoices.status, row.status), eq(einvoices.updatedAt, row.updatedAt)))
    .returning({ id: einvoices.id });
  return claimed.length > 0;
}

export function listPendingSiiStatus(limit: number) {
  return db.select({
    id: einvoices.id,
    orgId: einvoices.orgId,
    providerToken: einvoices.providerToken,
    environment: einvoices.environment,
  })
    .from(einvoices)
    .where(and(
      eq(einvoices.provider, 'openfactura'),
      eq(einvoices.status, 'sent'),
      isNotNull(einvoices.providerToken),
      lt(einvoices.statusChecks, STATUS_MAX_ATTEMPTS),
      // Only organizations the cron can actually query: Chilean, with credentials.
      sql`EXISTS (SELECT 1 FROM einvoice_credentials c JOIN organizations o ON o.id = c.org_id WHERE c.org_id = "einvoices"."org_id" AND o.country = 'CL')`,
    ))
    // Documents that were just checked (or failed to be) go to the back so they cannot starve the rest.
    .orderBy(einvoices.updatedAt, einvoices.id)
    .limit(limit);
}

/** The result of one SII status lookup: `status` is null when the lookup itself failed. */
export interface StatusCheck {
  id: string;
  orgId: string;
  status: EmitStatus | null;
}

export async function applyStatusChecks(checks: StatusCheck[]) {
  if (checks.length === 0) return;
  const now = new Date();
  const [first, ...rest] = checks.map(({ id, orgId, status }) => {
    const set = status === null
      ? { statusChecks: sql`${einvoices.statusChecks} + 1`, updatedAt: now }
      : { status, updatedAt: now };
    return db.update(einvoices).set(set).where(and(eq(einvoices.id, id), eq(einvoices.orgId, orgId)));
  });
  await db.batch([first, ...rest]);

  // A credit note that SII rejected after being sent does not void its original any more.
  const rejectedNotes = checks.filter((check) => check.status === 'rejected');
  if (rejectedNotes.length === 0) return;
  const [firstNote, ...restNotes] = rejectedNotes.map(({ id }) =>
    db.update(einvoices)
      .set({ voidedAt: null })
      .where(and(
        eq(einvoices.id, sql`(SELECT references_id FROM einvoices WHERE id = ${id} AND doc_type = 'nota_credito')`),
        // Keep einvoices_charge_uniq satisfied: a newer document may already hold the charge.
        sql`NOT EXISTS (SELECT 1 FROM einvoices o WHERE o.charge_id = "einvoices"."charge_id" AND o.doc_type <> 'nota_credito' AND o.voided_at IS NULL)`,
      )));
  await db.batch([firstNote, ...restNotes]);
}
