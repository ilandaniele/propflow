import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createSmokeDb, seedOrg, seedProperty, type SmokeHandle } from './setup';
import * as schema from '@/lib/db/schema';

const dbBox = vi.hoisted(() => ({ current: undefined as unknown }));
const auth = vi.hoisted(() => ({ orgId: '' }));
const uploadFile = vi.hoisted(() => vi.fn(async () => undefined));
const logMock = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), adminAction: vi.fn() }));
vi.mock('@/lib/db', () => ({
  get db() {
    return dbBox.current;
  },
}));
vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn(async () => ({ userId: 'user-1', orgId: auth.orgId, role: 'admin', profile: {} })),
}));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: vi.fn(() => ({ success: true })) }));
vi.mock('@/lib/log', () => ({ log: logMock }));
vi.mock('@/lib/storage', () => ({ uploadFile }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const API_KEY_STUB = 'stub-apikey-not-real';
const TEST_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');

let smoke: SmokeHandle;
let fetchMock: ReturnType<typeof vi.fn>;
let nextFolio = 100;

beforeAll(async () => {
  smoke = await createSmokeDb();
  dbBox.current = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', TEST_ENCRYPTION_KEY);
  vi.stubEnv('NUBEFACT_API_URL', '');
  vi.stubEnv('NUBEFACT_API_TOKEN', '');
  fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/status')) return Response.json({ estado: 'Aceptado' });
    nextFolio += 1;
    return Response.json({ TOKEN: `tok-${nextFolio}`, FOLIO: nextFolio, PDF: 'cGRm', XML: 'eG1s' });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function seedChargedOrg(country: string, amounts: string[]) {
  const org = await seedOrg(smoke.db, { country });
  const property = await seedProperty(smoke.db, org.id);
  const [unit] = await smoke.db.insert(schema.units).values({ orgId: org.id, propertyId: property.id, label: '101' }).returning();
  const [tenant] = await smoke.db.insert(schema.tenants).values({ orgId: org.id, fullName: 'Ana Pérez', unitId: unit.id }).returning();
  const [contract] = await smoke.db.insert(schema.contracts)
    .values({ orgId: org.id, tenantId: tenant.id, unitId: unit.id, startDate: '2026-01-01', monthlyRent: amounts[0] })
    .returning();
  const charges = await smoke.db.insert(schema.charges)
    .values(amounts.map((amount, i) => ({
      orgId: org.id, contractId: contract.id, tenantId: tenant.id, amount, period: `2026-${String(i + 1).padStart(2, '0')}`,
    })))
    .returning();
  return { org, charges };
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const SII_FIELDS = {
  country: 'CL',
  environment: 'sandbox',
  api_key: API_KEY_STUB,
  emisor_rut: '76.192.083-9',
  emisor_name: 'Inmobiliaria Demo SpA',
  emisor_giro: 'Arriendo de inmuebles',
  emisor_acteco: '681011',
  emisor_address: 'Av. Apoquindo 1000',
  emisor_comuna: 'Las Condes',
  emisor_sucursal: '',
};

async function configureSii(orgId: string) {
  const { saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
  auth.orgId = orgId;
  expect((await saveEinvoiceSettingsAction(null, form(SII_FIELDS))).error).toBeUndefined();
}

const boletaForm = (chargeId: string) => form({ charge_id: chargeId, doc_type: 'boleta', customer_doc_type: 'none', customer_doc_number: '', customer_name: 'Ana Pérez' });

function docsOf(orgId: string) {
  return smoke.db.select().from(schema.einvoices).where(eq(schema.einvoices.orgId, orgId)).orderBy(schema.einvoices.createdAt);
}

describe('SII e-invoicing (real SQL, mocked OpenFactura)', () => {
  it('never calls the provider for a Chilean org without credentials', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    auth.orgId = org.id;

    const result = await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect(result.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'not_configured' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await docsOf(org.id)).toHaveLength(0);
  });

  it('stores the API key encrypted and never returns it', async () => {
    const { getEinvoiceSettingsView } = await import('@/lib/einvoice/settings');
    const { org } = await seedChargedOrg('PE', ['100']);
    await configureSii(org.id);

    const [row] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id));
    expect(row.apiKeyEnc).not.toContain(API_KEY_STUB);
    expect(row.emisorRut).toBe('76192083-9');
    const view = await getEinvoiceSettingsView(org.id);
    expect(view.country).toBe('CL');
    expect(JSON.stringify(view)).not.toContain(API_KEY_STUB);
    expect(JSON.stringify(logMock)).not.toContain(API_KEY_STUB);

    const { saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    expect((await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, api_key: '' }))).error).toBeUndefined();
    const [kept] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id));
    expect(kept.apiKeyEnc).toBe(row.apiKeyEnc);
  });

  it('issues a boleta with folio and files, then voids it with one nota de crédito', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('PE', ['119000']);
    await configureSii(org.id);

    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();
    const [boleta] = await docsOf(org.id);
    expect(boleta).toMatchObject({
      docType: 'boleta', series: '39', number: 1, provider: 'openfactura', status: 'sent', currency: 'CLP',
      total: '119000', base: '100000', igv: '19000', folio: nextFolio, providerToken: `tok-${nextFolio}`,
      pdfKey: `${org.id}/einvoices/${boleta.id}.pdf`, xmlKey: `${org.id}/einvoices/${boleta.id}.xml`,
    });
    expect(uploadFile).toHaveBeenCalledTimes(2);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).apikey).toBe(API_KEY_STUB);
    expect(JSON.parse(init.body as string).dte.Encabezado.IdDoc.TipoDTE).toBe(39);

    expect((await createCreditNoteAction(null, form({ einvoice_id: boleta.id }))).error).toBeUndefined();
    const docs = await docsOf(org.id);
    const note = docs.find((d) => d.docType === 'nota_credito');
    expect(note).toMatchObject({ series: '61', referencesId: boleta.id, chargeId: charges[0].id, status: 'sent', total: '119000' });
    const ncBody = JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string);
    expect(ncBody.dte.Referencia[0]).toMatchObject({ TpoDocRef: '39', FolioRef: String(boleta.folio), CodRef: '1' });

    const again = await createCreditNoteAction(null, form({ einvoice_id: boleta.id }));
    expect(again.error).toMatchObject({ details: { reason: 'already_voided' } });
    const onNote = await createCreditNoteAction(null, form({ einvoice_id: note!.id }));
    expect(onNote.error).toMatchObject({ details: { reason: 'not_voidable' } });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const { listEinvoices } = await import('@/lib/einvoice/queries');
    const listed = (await listEinvoices(org.id, 1)).items;
    expect(listed.find((d) => d.id === boleta.id)?.voided).toBe(true);
  });

  it('issues a factura with receptor details and rejects an invalid RUT', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('PE', ['450000']);
    await configureSii(org.id);
    const facturaFields = {
      charge_id: charges[0].id, doc_type: 'factura', customer_doc_type: 'rut', customer_name: 'Empresa Ltda',
      customer_giro: 'Comercio', customer_address: 'Calle 1', customer_comuna: 'Providencia',
    };

    const bad = await emitEinvoiceAction(null, form({ ...facturaFields, customer_doc_number: '11.111.111-2' }));
    expect(bad.error).toMatchObject({ details: { reason: 'invalid_rut' } });
    expect(fetchMock).not.toHaveBeenCalled();

    expect((await emitEinvoiceAction(null, form({ ...facturaFields, customer_doc_number: '11.111.111-1' }))).error).toBeUndefined();
    const [factura] = await docsOf(org.id);
    expect(factura).toMatchObject({
      docType: 'factura', series: '33', customerDocType: 'rut', customerDocNumber: '11111111-1',
      total: '450000', base: '378151', igv: '71849',
      customerDetails: { giro: 'Comercio', address: 'Calle 1', comuna: 'Providencia' },
    });
  });

  it('isolates orgs: credentials, documents and credit notes', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const other = await seedChargedOrg('PE', ['119000']);
    await configureSii(other.org.id);
    expect((await emitEinvoiceAction(null, boletaForm(other.charges[0].id))).error).toBeUndefined();
    const [otherDoc] = await docsOf(other.org.id);

    const mine = await seedChargedOrg('CL', ['119000']);
    auth.orgId = mine.org.id;
    fetchMock.mockClear();
    expect((await emitEinvoiceAction(null, boletaForm(mine.charges[0].id))).error?.details).toMatchObject({ reason: 'not_configured' });
    expect((await emitEinvoiceAction(null, boletaForm(other.charges[0].id))).error?.code).toBe('NOT_FOUND');
    expect((await createCreditNoteAction(null, form({ einvoice_id: otherDoc.id }))).error?.code).toBe('NOT_FOUND');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await docsOf(mine.org.id)).toHaveLength(0);
  });

  it('keeps Peruvian orgs on the SUNAT provider without calling OpenFactura', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('PE', ['1180']);
    auth.orgId = org.id;

    const result = await emitEinvoiceAction(null, form({
      charge_id: charges[0].id, doc_type: 'boleta', customer_doc_type: 'dni', customer_doc_number: '12345678', customer_name: 'Ana',
    }));
    expect(result.error).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await docsOf(org.id))[0]).toMatchObject({ provider: 'sandbox', series: 'B001', currency: 'PEN' });
  });

  it('syncs SII status for sent documents', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { org, charges } = await seedChargedOrg('PE', ['119000']);
    await configureSii(org.id);
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();

    const summary = await syncSiiStatuses(500);
    expect(summary.resolved).toBeGreaterThanOrEqual(1);
    const [doc] = await docsOf(org.id);
    expect(doc.status).toBe('accepted');
    expect(fetchMock.mock.calls.some(([url]) => url === `https://dev-api.haulmer.com/v2/dte/document/${doc.providerToken}/status`)).toBe(true);
  });
});
