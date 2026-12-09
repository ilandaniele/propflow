import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { eq, ne, sql } from 'drizzle-orm';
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
  tax_treatment: 'afecto',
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
  return smoke.db.select().from(schema.einvoices).where(eq(schema.einvoices.orgId, orgId)).orderBy(schema.einvoices.createdAt, sql`rowid`);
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

    const summary = await syncSiiStatuses({ limit: 500 });
    expect(summary.resolved).toBeGreaterThanOrEqual(1);
    const [doc] = await docsOf(org.id);
    expect(doc.status).toBe('accepted');
    expect(fetchMock.mock.calls.some(([url]) => url === `https://dev-api.haulmer.com/v2/dte/document/${doc.providerToken}/status`)).toBe(true);
  });
});

// ---- Review fixes (PF-MEJ-38) ----------------------------------------------------------------

const TIMEOUT = () => new DOMException('The operation timed out.', 'TimeoutError');
const postsOf = () => fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST') as [string, RequestInit][];
const bodyOf = (init: RequestInit) => JSON.parse(init.body as string);

/** Answers POST /document with `post` and the status lookups with the defaults. */
function failPosts(post: () => Response | Promise<Response>) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return post();
    if (url.endsWith('/status')) return Response.json({ estado: 'Aceptado' });
    return Response.json({});
  });
}

function restorePosts() {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/status')) return Response.json({ estado: 'Aceptado' });
    nextFolio += 1;
    return Response.json({ TOKEN: `tok-${nextFolio}`, FOLIO: nextFolio, PDF: 'cGRm', XML: 'eG1s' });
  });
}

const rowOf = async (id: string) => (await smoke.db.select().from(schema.einvoices).where(eq(schema.einvoices.id, id)))[0];

/** Stops the cron from looking at documents of other tests. */
async function quiesceOthers(orgId: string) {
  await smoke.db.update(schema.einvoices).set({ statusChecks: 48 }).where(ne(schema.einvoices.orgId, orgId));
}

const idForm = (id: string) => form({ einvoice_id: id });
const factureForm = (chargeId: string) => form({
  charge_id: chargeId, doc_type: 'factura', customer_doc_type: 'rut', customer_doc_number: '11.111.111-1',
  customer_name: 'Empresa Ltda', customer_giro: 'Comercio', customer_address: 'Calle 1', customer_comuna: 'Providencia',
});

describe('H1: a failed credit note does not void the document', () => {
  it('leaves the original voidable and retries the void on the same row', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { listEinvoices } = await import('@/lib/einvoice/queries');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();
    const [boleta] = await docsOf(org.id);

    failPosts(() => Response.json({}, { status: 503 }));
    const failed = await createCreditNoteAction(null, idForm(boleta.id));
    expect(failed.error).toMatchObject({ code: 'PROVIDER_ERROR', details: { reason: 'provider_error' } });
    const [, note] = await docsOf(org.id);
    expect(note).toMatchObject({ docType: 'nota_credito', status: 'error', referencesId: boleta.id });
    expect((await rowOf(boleta.id)).voidedAt).toBeNull();
    expect((await listEinvoices(org.id, 1)).items.find((d) => d.id === boleta.id)?.voided).toBe(false);

    restorePosts();
    expect((await createCreditNoteAction(null, idForm(boleta.id))).error).toBeUndefined();
    const docs = await docsOf(org.id);
    expect(docs).toHaveLength(2);
    expect(docs[1]).toMatchObject({ id: note.id, status: 'sent' });
    expect((await rowOf(boleta.id)).voidedAt).not.toBeNull();
    expect((await listEinvoices(org.id, 1)).items.find((d) => d.id === boleta.id)?.voided).toBe(true);
    const keys = postsOf().slice(1).map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys).toEqual([note.id, note.id]);
  });

  it('keeps the document voidable after a rejected credit note too', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [boleta] = await docsOf(org.id);

    failPosts(() => Response.json({ error: { code: 'OF-10', message: 'Validation error' } }, { status: 400 }));
    const rejected = await createCreditNoteAction(null, idForm(boleta.id));
    expect(rejected.error).toMatchObject({ code: 'PROVIDER_ERROR', details: { reason: 'provider_rejected', message: 'OF-10 Validation error' } });
    expect((await rowOf(boleta.id)).voidedAt).toBeNull();
  });

  it('un-voids the original when SII rejects a credit note that was sent', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { listEinvoices } = await import('@/lib/einvoice/queries');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [boleta] = await docsOf(org.id);
    await createCreditNoteAction(null, idForm(boleta.id));
    const [, note] = await docsOf(org.id);
    await smoke.db.update(schema.einvoices).set({ status: 'accepted' }).where(eq(schema.einvoices.id, boleta.id));
    await quiesceOthers(org.id);

    fetchMock.mockImplementation(async () => Response.json({ estado: 'Rechazado' }));
    await syncSiiStatuses({ limit: 500 });
    expect((await rowOf(note.id)).status).toBe('rejected');
    expect((await rowOf(boleta.id)).voidedAt).toBeNull();
    expect((await listEinvoices(org.id, 1)).items.find((d) => d.id === boleta.id)?.voided).toBe(false);
  });
});

describe('H2: failed emissions are retryable', () => {
  it('retries after a timeout with the same Idempotency-Key and recovers the document from OF-06', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);

    failPosts(() => { throw TIMEOUT(); });
    const first = await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect(first.error).toMatchObject({ code: 'PROVIDER_ERROR', details: { reason: 'provider_error' } });
    const [errored] = await docsOf(org.id);
    expect(errored).toMatchObject({ status: 'error', folio: null, environment: 'sandbox' });
    // The failed document still holds the charge: no second one can be emitted next to it.
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error?.code).toBe('CONFLICT');

    // The first attempt did reach the provider: it answers OF-06 with the original token.
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ error: { code: 'OF-06', message: 'used', token: 'tok-lost' } }, { status: 400 });
      if (url.endsWith('/status')) return Response.json({ estado: 'Aceptado' });
      if (url.endsWith('/json')) return Response.json({ json: { Encabezado: { IdDoc: { Folio: 4242 } } } });
      if (url.endsWith('/pdf')) return Response.json({ pdf: 'cGRm' });
      return Response.json({ xml: 'eG1s' });
    });
    expect((await retryEinvoiceAction(null, idForm(errored.id))).error).toBeUndefined();

    const docs = await docsOf(org.id);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      id: errored.id, status: 'accepted', folio: 4242, providerToken: 'tok-lost', error: null,
      pdfKey: `${org.id}/einvoices/${errored.id}.pdf`,
    });
    const keys = postsOf().map(([, init]) => (init.headers as Record<string, string>)['Idempotency-Key']);
    expect(keys).toEqual([errored.id, errored.id]);
    // The retry keeps the issue date of the first attempt.
    expect(bodyOf(postsOf()[1][1]).dte.Encabezado.IdDoc.FchEmis).toBe(errored.issueDate);
  });

  it('keeps a retry that could not read the document back retryable', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    failPosts(() => { throw TIMEOUT(); });
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [errored] = await docsOf(org.id);

    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? Response.json({ error: { code: 'OF-06', message: 'used', token: 'tok-lost' } }, { status: 400 })
        : Response.json({}, { status: 500 }));
    expect((await retryEinvoiceAction(null, idForm(errored.id))).error).toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(await rowOf(errored.id)).toMatchObject({ status: 'error', folio: null });

    restorePosts();
    expect((await retryEinvoiceAction(null, idForm(errored.id))).error).toBeUndefined();
    expect(await rowOf(errored.id)).toMatchObject({ status: 'sent', folio: nextFolio });
  });

  it('on bad credentials gives auth_failed, frees the charge and consumes nothing', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { listEmittableCharges } = await import('@/lib/einvoice/queries');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);

    for (const status of [401, 403]) {
      failPosts(() => Response.json({ error: { code: 'OF-01', message: 'bad apikey' } }, { status }));
      const result = await emitEinvoiceAction(null, boletaForm(charges[0].id));
      expect(result.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'auth_failed' } });
      expect(await docsOf(org.id)).toHaveLength(0);
      expect((await listEmittableCharges(org.id)).map((c) => c.id)).toContain(charges[0].id);
    }
    restorePosts();
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();
    expect(await docsOf(org.id)).toHaveLength(1);
  });

  it('keeps a retried row as error on bad credentials, since it may exist at the provider', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    failPosts(() => Response.json({}, { status: 503 }));
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [errored] = await docsOf(org.id);

    failPosts(() => Response.json({ error: { code: 'OF-01', message: 'bad apikey' } }, { status: 401 }));
    expect((await retryEinvoiceAction(null, idForm(errored.id))).error).toMatchObject({ details: { reason: 'auth_failed' } });
    expect(await rowOf(errored.id)).toMatchObject({ status: 'error' });
  });

  it('retries a stale pending row (result lost after the provider call) but not a fresh one', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [doc] = await docsOf(org.id);
    // As if saveEmitResult had thrown: the provider has the document, the row never learned.
    await smoke.db.update(schema.einvoices)
      .set({ status: 'pending', folio: null, providerToken: null, updatedAt: new Date() })
      .where(eq(schema.einvoices.id, doc.id));
    fetchMock.mockClear();

    expect((await retryEinvoiceAction(null, idForm(doc.id))).error).toMatchObject({ details: { reason: 'not_retryable' } });
    expect(fetchMock).not.toHaveBeenCalled();

    await smoke.db.update(schema.einvoices).set({ updatedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(schema.einvoices.id, doc.id));
    restorePosts();
    expect((await retryEinvoiceAction(null, idForm(doc.id))).error).toBeUndefined();
    expect(await rowOf(doc.id)).toMatchObject({ status: 'sent', folio: nextFolio });
  });

  it('does not send the same document twice when two retries race', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    failPosts(() => Response.json({}, { status: 503 }));
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [errored] = await docsOf(org.id);

    fetchMock.mockClear();
    restorePosts();
    await Promise.all([retryEinvoiceAction(null, idForm(errored.id)), retryEinvoiceAction(null, idForm(errored.id))]);
    expect(postsOf()).toHaveLength(1);
  });

  it('never retries a delivered document, a rejection issued by SII, or another org\'s document', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [doc] = await docsOf(org.id);
    fetchMock.mockClear();

    expect((await retryEinvoiceAction(null, idForm(doc.id))).error).toMatchObject({ details: { reason: 'not_retryable' } });
    await smoke.db.update(schema.einvoices).set({ status: 'rejected' }).where(eq(schema.einvoices.id, doc.id));
    expect((await retryEinvoiceAction(null, idForm(doc.id))).error).toMatchObject({ details: { reason: 'not_retryable' } });

    const other = await seedChargedOrg('CL', ['119000']);
    await configureSii(other.org.id);
    expect((await retryEinvoiceAction(null, idForm(doc.id))).error?.code).toBe('NOT_FOUND');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not retry a document of another environment', async () => {
    const { emitEinvoiceAction, retryEinvoiceAction, saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    failPosts(() => Response.json({}, { status: 503 }));
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [errored] = await docsOf(org.id);

    expect((await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, environment: 'production' }))).error).toBeUndefined();
    fetchMock.mockClear();
    expect((await retryEinvoiceAction(null, idForm(errored.id))).error).toMatchObject({ details: { reason: 'not_retryable' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('M1: the status cron works per environment and gives up', () => {
  it('looks a document up where it was emitted, even after the org switched environment', async () => {
    const { emitEinvoiceAction, createCreditNoteAction, saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [doc] = await docsOf(org.id);
    expect(doc.environment).toBe('sandbox');

    expect((await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, environment: 'production', api_key: 'stub-production-key' }))).error).toBeUndefined();
    await quiesceOthers(org.id);
    fetchMock.mockClear();
    await syncSiiStatuses({ limit: 500 });
    const urls = fetchMock.mock.calls.map(([url]) => url as string);
    expect(urls).toContain(`https://dev-api.haulmer.com/v2/dte/document/${doc.providerToken}/status`);
    expect(urls.some((url) => url.startsWith('https://api.haulmer.com/'))).toBe(false);

    // And a sandbox document cannot be voided with production credentials.
    await smoke.db.update(schema.einvoices).set({ status: 'accepted' }).where(eq(schema.einvoices.id, doc.id));
    expect((await createCreditNoteAction(null, idForm(doc.id))).error).toMatchObject({ details: { reason: 'not_voidable' } });
  });

  it('counts failed lookups, moves the row back and stops after 48', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { STATUS_MAX_ATTEMPTS } = await import('@/lib/einvoice/retry');
    const { org, charges } = await seedChargedOrg('CL', ['119000', '238000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    await emitEinvoiceAction(null, boletaForm(charges[1].id));
    const [older, newer] = await docsOf(org.id);
    await smoke.db.update(schema.einvoices).set({ updatedAt: new Date(Date.now() - 2 * 3_600_000) }).where(eq(schema.einvoices.id, older.id));
    await smoke.db.update(schema.einvoices).set({ updatedAt: new Date(Date.now() - 3_600_000) }).where(eq(schema.einvoices.id, newer.id));
    await quiesceOthers(org.id);

    fetchMock.mockImplementation(async () => Response.json({}, { status: 500 }));
    // Oldest first: with room for one document only the older one is looked up.
    expect(await syncSiiStatuses({ limit: 1 })).toMatchObject({ checked: 1, failed: 1 });
    expect(await rowOf(older.id)).toMatchObject({ status: 'sent', statusChecks: 1 });
    expect((await rowOf(newer.id)).statusChecks).toBe(0);
    // The failed one now sits behind the other.
    await syncSiiStatuses({ limit: 1 });
    expect((await rowOf(newer.id)).statusChecks).toBe(1);

    await smoke.db.update(schema.einvoices).set({ statusChecks: STATUS_MAX_ATTEMPTS }).where(eq(schema.einvoices.orgId, org.id));
    fetchMock.mockClear();
    expect(await syncSiiStatuses({ limit: 500 })).toMatchObject({ checked: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('M2: the status cron is bounded', () => {
  async function emitAll(orgId: string, charges: { id: string }[]) {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    for (const charge of charges) expect((await emitEinvoiceAction(null, boletaForm(charge.id))).error).toBeUndefined();
    return docsOf(orgId);
  }

  it('never has more than 3 lookups in flight', async () => {
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { org, charges } = await seedChargedOrg('CL', ['1000', '2000', '3000', '4000', '5000', '6000', '7000']);
    await configureSii(org.id);
    await emitAll(org.id, charges);
    await quiesceOthers(org.id);

    let inFlight = 0;
    let peak = 0;
    fetchMock.mockImplementation(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      return Response.json({ estado: 'Aceptado' });
    });
    expect(await syncSiiStatuses({ limit: 100 })).toMatchObject({ checked: 7, resolved: 7, skipped: 0 });
    expect(peak).toBe(3);
  });

  it('stops at the time budget and keeps what the finished chunks learned', async () => {
    const { syncSiiStatuses } = await import('@/lib/einvoice/status-sync');
    const { org, charges } = await seedChargedOrg('CL', ['1000', '2000', '3000', '4000', '5000']);
    await configureSii(org.id);
    await emitAll(org.id, charges);
    await quiesceOthers(org.id);

    fetchMock.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return Response.json({ estado: 'Aceptado' });
    });
    expect(await syncSiiStatuses({ limit: 100, budgetMs: 1, concurrency: 2 })).toMatchObject({ checked: 2, resolved: 2, skipped: 3 });
    const statuses = (await docsOf(org.id)).map((d) => d.status);
    expect(statuses.filter((s) => s === 'accepted')).toHaveLength(2);
    expect(statuses.filter((s) => s === 'sent')).toHaveLength(3);

    expect(await syncSiiStatuses({ limit: 100 })).toMatchObject({ checked: 3, skipped: 0 });
  });
});

describe('M3: the actions surface provider failures', () => {
  it('returns the provider message when the document is rejected', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    failPosts(() => Response.json({ error: { code: 'OF-10', message: 'Validation error' } }, { status: 400 }));

    const result = await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect(result.error).toMatchObject({ code: 'PROVIDER_ERROR', details: { reason: 'provider_rejected', message: 'OF-10 Validation error' } });
    expect((await docsOf(org.id))[0]).toMatchObject({ status: 'rejected', error: 'OF-10 Validation error' });
  });
});

describe('M4: factura amounts satisfy the SII totals', () => {
  it('splits a 650000 factura from the net, so total = net + IVA', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['650000']);
    await configureSii(org.id);
    expect((await emitEinvoiceAction(null, factureForm(charges[0].id))).error).toBeUndefined();
    const [factura] = await docsOf(org.id);
    expect(factura).toMatchObject({ docType: 'factura', total: '649999', base: '546218', igv: '103781' });
    const { Totales } = bodyOf(postsOf()[0][1]).dte.Encabezado;
    expect(Totales).toMatchObject({ MntNeto: 546218, IVA: 103781, MntTotal: 649999 });
    expect(Totales.MntNeto + Totales.IVA).toBe(Totales.MntTotal);
  });

  it('keeps the boleta equal to the charge', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['650000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect((await docsOf(org.id))[0]).toMatchObject({ total: '650000', base: '546218', igv: '103782' });
  });
});

describe('M5: tax treatment', () => {
  const { tax_treatment: _afecto, ...WITHOUT_TREATMENT } = SII_FIELDS;

  async function configureDefault(orgId: string) {
    const { saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    auth.orgId = orgId;
    expect((await saveEinvoiceSettingsAction(null, form(WITHOUT_TREATMENT))).error).toBeUndefined();
  }

  it('defaults to exento when the form does not say', async () => {
    const { getEinvoiceSettingsView } = await import('@/lib/einvoice/settings');
    const { org } = await seedChargedOrg('PE', ['100']);
    await configureDefault(org.id);
    expect((await getEinvoiceSettingsView(org.id)).sii?.taxTreatment).toBe('exento');
  });

  it('issues boleta exenta (41) and factura exenta (34) with MntExe and no IVA', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000', '650000']);
    await configureDefault(org.id);

    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();
    expect((await emitEinvoiceAction(null, factureForm(charges[1].id))).error).toBeUndefined();

    const docs = await docsOf(org.id);
    expect(docs.find((d) => d.docType === 'boleta_exenta')).toMatchObject({ series: '41', total: '119000', base: '0', igv: '0' });
    expect(docs.find((d) => d.docType === 'factura_exenta')).toMatchObject({ series: '34', total: '650000', base: '0', igv: '0' });
    const [boletaPost, facturaPost] = postsOf().map(([, init]) => bodyOf(init).dte);
    expect(boletaPost.Encabezado.IdDoc.TipoDTE).toBe(41);
    expect(boletaPost.Encabezado.Totales).toMatchObject({ MntExe: 119000, MntTotal: 119000 });
    expect(boletaPost.Encabezado.Totales).not.toHaveProperty('IVA');
    expect(facturaPost.Encabezado.IdDoc.TipoDTE).toBe(34);
    expect(facturaPost.Encabezado.Totales).toMatchObject({ MntExe: 650000, MntTotal: 650000 });
    expect(facturaPost.Encabezado.Totales).not.toHaveProperty('IVA');
  });

  it('voids an exempt document with a credit note (61) that references it and is exempt too', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureDefault(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [boleta] = await docsOf(org.id);

    expect((await createCreditNoteAction(null, idForm(boleta.id))).error).toBeUndefined();
    const note = postsOf().map(([, init]) => bodyOf(init).dte)[1];
    expect(note.Encabezado.IdDoc.TipoDTE).toBe(61);
    expect(note.Encabezado.Totales).toMatchObject({ MntExe: 119000, MntTotal: 119000 });
    expect(note.Encabezado.Totales).not.toHaveProperty('IVA');
    expect(note.Referencia[0]).toMatchObject({ TpoDocRef: '41', FolioRef: String(boleta.folio), CodRef: '1' });
  });

  it('keeps 39 for afecto orgs', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect((await docsOf(org.id))[0]).toMatchObject({ docType: 'boleta', series: '39' });
  });

  it('accepts the exempt document types in the database and rejects unknown ones', async () => {
    const { org, charges } = await seedChargedOrg('CL', ['100']);
    const row = {
      orgId: org.id, chargeId: charges[0].id, series: '41', number: 1, customerDocType: 'none', customerName: 'A',
      total: '100', base: '0', igv: '0', currency: 'CLP', provider: 'openfactura',
    };
    await expect(smoke.db.insert(schema.einvoices).values({ ...row, docType: 'boleta_exenta' })).resolves.toBeDefined();
    await expect(smoke.db.insert(schema.einvoices).values({ ...row, docType: 'ticket', number: 2 })).rejects.toThrow();
  });
});

describe('M6: a voided charge can be invoiced again', () => {
  it('allows a new document after a credit note went through, but not before', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { listEmittableCharges } = await import('@/lib/einvoice/queries');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [first] = await docsOf(org.id);
    const emittable = async () => (await listEmittableCharges(org.id)).map((c) => c.id);

    expect(await emittable()).not.toContain(charges[0].id);
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error?.code).toBe('CONFLICT');

    // A failed credit note does not free the charge.
    failPosts(() => Response.json({}, { status: 503 }));
    await createCreditNoteAction(null, idForm(first.id));
    expect(await emittable()).not.toContain(charges[0].id);
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error?.code).toBe('CONFLICT');

    restorePosts();
    expect((await createCreditNoteAction(null, idForm(first.id))).error).toBeUndefined();
    expect(await emittable()).toContain(charges[0].id);

    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error).toBeUndefined();
    const docs = await docsOf(org.id);
    expect(docs.filter((d) => d.docType === 'boleta')).toHaveLength(2);
    expect(await emittable()).not.toContain(charges[0].id);
    // The new document is protected from a double emit again.
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error?.code).toBe('CONFLICT');
  });

  it('still refuses a second active document for the same charge at the database level', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [doc] = await docsOf(org.id);
    const { id: _id, ...copy } = doc;
    await expect(smoke.db.insert(schema.einvoices).values({ ...copy, number: 99 })).rejects.toThrow();
  });
});

describe('Hardening', () => {
  it('requires the API key again when the environment changes', async () => {
    const { saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    const { org } = await seedChargedOrg('PE', ['100']);
    await configureSii(org.id);
    const [before] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id));

    const blank = await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, environment: 'production', api_key: '' }));
    expect(blank.error).toMatchObject({ details: { reason: 'api_key_required' } });
    const [unchanged] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id));
    expect(unchanged).toMatchObject({ environment: 'sandbox', apiKeyEnc: before.apiKeyEnc });

    expect((await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, environment: 'production', api_key: 'stub-production-key' }))).error).toBeUndefined();
    const [after] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id));
    expect(after.environment).toBe('production');
    expect(after.apiKeyEnc).not.toBe(before.apiKeyEnc);
  });

  it('removes the credentials, after which nothing is emitted', async () => {
    const { removeEinvoiceCredentialsAction, emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { getEinvoiceSettingsView } = await import('@/lib/einvoice/settings');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);

    expect((await removeEinvoiceCredentialsAction(null, form({}))).error).toBeUndefined();
    expect(await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, org.id))).toHaveLength(0);
    expect((await getEinvoiceSettingsView(org.id)).sii).toBeNull();
    fetchMock.mockClear();
    expect((await emitEinvoiceAction(null, boletaForm(charges[0].id))).error?.details).toMatchObject({ reason: 'not_configured' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('removes only the credentials of the calling org', async () => {
    const { removeEinvoiceCredentialsAction } = await import('@/app/actions/einvoices');
    const mine = await seedChargedOrg('CL', ['1']);
    const other = await seedChargedOrg('CL', ['1']);
    await configureSii(other.org.id);
    await configureSii(mine.org.id);
    await removeEinvoiceCredentialsAction(null, form({}));
    expect(await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, other.org.id))).toHaveLength(1);
  });

  it('does not decrypt the credentials of a Peruvian org, even corrupt ones', async () => {
    const { loadEinvoiceSettings } = await import('@/lib/einvoice/settings');
    const org = await seedOrg(smoke.db, { country: 'PE' });
    await smoke.db.insert(schema.einvoiceCredentials).values({
      orgId: org.id, provider: 'openfactura', apiKeyEnc: 'not-a-ciphertext', emisorRut: '76192083-9', emisorName: 'x',
      emisorGiro: 'x', emisorActeco: '681011', emisorAddress: 'x', emisorComuna: 'x',
    });
    logMock.warn.mockClear();
    expect(await loadEinvoiceSettings(org.id)).toEqual({ country: 'PE', sii: null });
    expect(logMock.warn).not.toHaveBeenCalled();
  });

  it('binds the stored API key to its org: a copied ciphertext is unreadable elsewhere', async () => {
    const { loadEinvoiceSettings } = await import('@/lib/einvoice/settings');
    const a = await seedChargedOrg('CL', ['1']);
    const b = await seedChargedOrg('CL', ['1']);
    await configureSii(a.org.id);
    await configureSii(b.org.id);
    const [credA] = await smoke.db.select().from(schema.einvoiceCredentials).where(eq(schema.einvoiceCredentials.orgId, a.org.id));
    await smoke.db.update(schema.einvoiceCredentials).set({ apiKeyEnc: credA.apiKeyEnc }).where(eq(schema.einvoiceCredentials.orgId, b.org.id));

    expect((await loadEinvoiceSettings(a.org.id)).sii?.apiKey).toBe(API_KEY_STUB);
    logMock.warn.mockClear();
    expect((await loadEinvoiceSettings(b.org.id)).sii).toBeNull();
    // Only the error name is logged, never its message.
    expect(JSON.stringify(logMock.warn.mock.calls)).not.toMatch(/authenticate|Unsupported state/i);
  });

  it('references the original by its stored issue date in the credit note', async () => {
    const { emitEinvoiceAction, createCreditNoteAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    const [boleta] = await docsOf(org.id);
    expect(boleta.issueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await smoke.db.update(schema.einvoices).set({ issueDate: '2026-01-15' }).where(eq(schema.einvoices.id, boleta.id));

    await createCreditNoteAction(null, idForm(boleta.id));
    expect(bodyOf(postsOf()[1][1]).dte.Referencia[0].FchRef).toBe('2026-01-15');
  });

  it('truncates the SII item name and rejects an oversized customer name', async () => {
    const { emitEinvoiceAction } = await import('@/app/actions/einvoices');
    const { org, charges } = await seedChargedOrg('CL', ['119000']);
    await configureSii(org.id);
    await smoke.db.update(schema.charges).set({ description: 'D'.repeat(200) }).where(eq(schema.charges.id, charges[0].id));
    await emitEinvoiceAction(null, boletaForm(charges[0].id));
    expect(bodyOf(postsOf()[0][1]).dte.Detalle[0].NmbItem).toHaveLength(80);

    const tooLong = await emitEinvoiceAction(null, form({
      charge_id: charges[0].id, doc_type: 'boleta', customer_doc_type: 'none', customer_name: 'N'.repeat(101),
    }));
    expect(tooLong.error?.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an all-zero emisor RUT', async () => {
    const { saveEinvoiceSettingsAction } = await import('@/app/actions/einvoices');
    const { org } = await seedChargedOrg('PE', ['100']);
    auth.orgId = org.id;
    expect((await saveEinvoiceSettingsAction(null, form({ ...SII_FIELDS, emisor_rut: '0-0' }))).error?.code).toBe('VALIDATION_ERROR');
  });

  it('only lets an organization be Peruvian or Chilean', async () => {
    const org = await seedOrg(smoke.db, { country: 'PE' });
    await expect(smoke.db.update(schema.organizations).set({ country: 'AR' }).where(eq(schema.organizations.id, org.id))).rejects.toThrow();
    await expect(seedOrg(smoke.db, { country: 'XX' })).rejects.toThrow();
    await expect(smoke.db.update(schema.organizations).set({ country: 'CL' }).where(eq(schema.organizations.id, org.id))).resolves.toBeDefined();
  });
});
