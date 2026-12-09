import { sqliteTable, text, integer, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, json, ts, money } from './columns';
import { organizations } from './core';
import { charges } from './finance';

export const einvoiceSeries = sqliteTable('einvoice_series', {
  id:         id(),
  orgId:      text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  docType:    text('doc_type').notNull(),
  series:     text('series').notNull(),
  nextNumber: integer('next_number').notNull().default(1),
  createdAt:  ts('created_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('einvoice_series_org_type_series_uniq').on(t.orgId, t.docType, t.series),
  check('einvoice_series_doc_type_check', sql`doc_type IN ('boleta','factura','boleta_exenta','factura_exenta','nota_credito')`),
  check('einvoice_series_next_number_check', sql`next_number >= 1`),
]);

export interface EinvoiceCustomerDetails {
  giro: string;
  address: string;
  comuna: string;
}

export const einvoices = sqliteTable('einvoices', {
  id:                id(),
  orgId:             text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  chargeId:          text('charge_id').notNull().references(() => charges.id, { onDelete: 'restrict' }),
  docType:           text('doc_type').notNull(),
  series:            text('series').notNull(),
  number:            integer('number').notNull(),
  customerDocType:   text('customer_doc_type').notNull(),
  customerDocNumber: text('customer_doc_number'),
  customerName:      text('customer_name').notNull(),
  customerDetails:   json<EinvoiceCustomerDetails>('customer_details'),
  total:             money('total').notNull(),
  base:              money('base').notNull(),
  igv:               money('igv').notNull(),
  currency:          text('currency').notNull().default('PEN'),
  provider:          text('provider').notNull(),
  status:            text('status').notNull().default('pending'),
  providerResponse:  json<unknown>('provider_response'),
  providerToken:     text('provider_token'),
  folio:             integer('folio'),
  pdfUrl:            text('pdf_url'),
  pdfKey:            text('pdf_key'),
  xmlKey:            text('xml_key'),
  referencesId:      text('references_id'),
  error:             text('error'),
  // OpenFactura environment the document was emitted in: the status cron must query that one, not the org's current setting.
  environment:       text('environment'),
  // Calendar date (America/Santiago) sent as FchEmis; credit notes reference it as FchRef.
  issueDate:         text('issue_date'),
  // Failed SII status lookups; the cron stops polling after STATUS_MAX_ATTEMPTS.
  statusChecks:      integer('status_checks').notNull().default(0),
  // Set on the original when a credit note (sent/accepted) voids it, which frees the charge for a new document.
  voidedAt:          ts('voided_at'),
  createdAt:         ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:         ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('einvoices_org_series_number_uniq').on(t.orgId, t.series, t.number),
  uniqueIndex('einvoices_charge_uniq').on(t.chargeId).where(sql`doc_type <> 'nota_credito' AND voided_at IS NULL`),
  uniqueIndex('einvoices_references_uniq').on(t.referencesId),
  index('idx_einvoices_org_created').on(t.orgId, t.createdAt),
  index('idx_einvoices_status_provider').on(t.status, t.provider),
  check('einvoices_doc_type_check', sql`doc_type IN ('boleta','factura','boleta_exenta','factura_exenta','nota_credito')`),
  check('einvoices_customer_doc_type_check', sql`customer_doc_type IN ('dni','ruc','rut','none')`),
  check('einvoices_provider_check', sql`provider IN ('sandbox','nubefact','openfactura')`),
  check('einvoices_status_check', sql`status IN ('pending','accepted_sandbox','sent','accepted','rejected','error')`),
  check('einvoices_environment_check', sql`environment IS NULL OR environment IN ('sandbox','production')`),
]);

export const einvoiceCredentials = sqliteTable('einvoice_credentials', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  provider:       text('provider').notNull(),
  environment:    text('environment').notNull().default('sandbox'),
  taxTreatment:   text('tax_treatment').notNull().default('exento'),
  apiKeyEnc:      text('api_key_enc').notNull(),
  emisorRut:      text('emisor_rut').notNull(),
  emisorName:     text('emisor_name').notNull(),
  emisorGiro:     text('emisor_giro').notNull(),
  emisorActeco:   text('emisor_acteco').notNull(),
  emisorAddress:  text('emisor_address').notNull(),
  emisorComuna:   text('emisor_comuna').notNull(),
  emisorSucursal: text('emisor_sucursal'),
  createdAt:      ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:      ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('einvoice_credentials_org_provider_uniq').on(t.orgId, t.provider),
  check('einvoice_credentials_provider_check', sql`provider IN ('openfactura')`),
  check('einvoice_credentials_environment_check', sql`environment IN ('sandbox','production')`),
  check('einvoice_credentials_tax_treatment_check', sql`tax_treatment IN ('exento','afecto')`),
]);
