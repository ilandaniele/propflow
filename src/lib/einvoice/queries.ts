import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { charges, einvoiceSeries, einvoices, tenants } from '@/lib/db/schema';
import type { EinvoiceCustomerDetails } from '@/lib/db/schema/einvoices';
import type { Amounts, CustomerDocType, DocType } from './calc';
import type { SiiDocType } from './chile';
import type { EmitResult, EmitStatus, ProviderName } from './providers';

export const EINVOICE_PAGE_SIZE = 50;
const EMITTABLE_CHARGES_LIMIT = 100;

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
    error: einvoices.error,
    createdAt: einvoices.createdAt,
    voided: sql<boolean>`EXISTS (SELECT 1 FROM einvoices nc WHERE nc.org_id = "einvoices"."org_id" AND nc.references_id = "einvoices"."id")`.mapWith(Boolean),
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
    .leftJoin(einvoices, eq(einvoices.chargeId, charges.id))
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
    .leftJoin(einvoices, eq(einvoices.chargeId, charges.id))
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

export async function saveEmitResult(id: string, result: Omit<EmitResult, 'files'>, keys: { pdfKey?: string; xmlKey?: string } = {}) {
  const { status, providerResponse, pdfUrl, error, providerToken, folio } = result;
  await db.update(einvoices)
    .set({ status, providerResponse, pdfUrl, error, providerToken, folio, ...keys, updatedAt: new Date() })
    .where(eq(einvoices.id, id));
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
    status: einvoices.status,
    folio: einvoices.folio,
    createdAt: einvoices.createdAt,
  })
    .from(einvoices)
    .where(and(eq(einvoices.id, id), eq(einvoices.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export function listPendingSiiStatus(limit: number) {
  return db.select({ id: einvoices.id, orgId: einvoices.orgId, providerToken: einvoices.providerToken })
    .from(einvoices)
    .where(and(eq(einvoices.provider, 'openfactura'), eq(einvoices.status, 'sent'), isNotNull(einvoices.providerToken)))
    .orderBy(einvoices.updatedAt)
    .limit(limit);
}

export async function updateEinvoiceStatuses(updates: { id: string; orgId: string; status: EmitStatus }[]) {
  if (updates.length === 0) return;
  const [first, ...rest] = updates.map(({ id, orgId, status }) =>
    db.update(einvoices)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(einvoices.id, id), eq(einvoices.orgId, orgId))));
  await db.batch([first, ...rest]);
}
