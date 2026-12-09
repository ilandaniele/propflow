import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AUTH_FAILED,
  RECOVERY_FAILED,
  buildOpenFacturaPayload,
  createOpenFacturaProvider,
  mapSiiStatus,
  type SiiConfig,
  type SiiDocument,
} from '@/lib/einvoice/openfactura';
import { selectProviderByCountry } from '@/lib/einvoice/providers';

const logMock = vi.hoisted(() => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/log', () => ({ log: logMock }));

const API_KEY_STUB = 'stub-apikey-not-real';

const config: SiiConfig = {
  apiKey: API_KEY_STUB,
  environment: 'sandbox',
  taxTreatment: 'afecto',
  emisor: {
    rut: '76192083-9', name: 'Inmobiliaria Demo SpA', giro: 'Arriendo de inmuebles', acteco: '681011',
    address: 'Av. Apoquindo 1000', comuna: 'Las Condes', sucursal: null,
  },
};

const boleta: SiiDocument = {
  id: '11111111-1111-4111-8111-111111111111',
  docType: 'boleta',
  customerDocNumber: null,
  customerName: 'Ana Pérez',
  customerDetails: null,
  total: '119000',
  base: '100000',
  igv: '19000',
  description: 'Arriendo 2026-11',
  issueDate: '2026-11-30',
};

const factura: SiiDocument = {
  ...boleta,
  docType: 'factura',
  customerDocNumber: '11111111-1',
  customerName: 'Empresa Ltda',
  customerDetails: { giro: 'Comercio', address: 'Calle 1', comuna: 'Providencia' },
};

function stubFetch(response: Response | Error) {
  const fetchMock = vi.fn(async (..._args: unknown[]) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('buildOpenFacturaPayload', () => {
  it('builds a boleta (39) with gross item price and generic receptor', () => {
    const { response, dte } = buildOpenFacturaPayload(config.emisor, boleta);
    expect(response).toEqual(['FOLIO', 'PDF', 'XML']);
    expect(dte.Encabezado.IdDoc).toEqual({ TipoDTE: 39, Folio: 0, FchEmis: '2026-11-30', IndServicio: '3' });
    expect(dte.Encabezado.Receptor).toEqual({ RUTRecep: '66666666-6' });
    expect(dte.Encabezado.Totales).toEqual({ MntNeto: 100000, IVA: 19000, MntTotal: 119000, TotalPeriodo: 119000, VlrPagar: 119000 });
    expect(dte.Detalle[0]).toMatchObject({ PrcItem: 119000, MontoItem: 119000 });
  });

  it('builds a factura (33) with net item price, receptor details and payment form', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, factura);
    expect(dte.Encabezado.IdDoc).toMatchObject({ TipoDTE: 33, Folio: 0, FmaPago: '1' });
    expect(dte.Encabezado.Emisor).toMatchObject({ RUTEmisor: '76192083-9', RznSoc: 'Inmobiliaria Demo SpA', Acteco: 681011 });
    expect(dte.Encabezado.Receptor).toEqual({
      RUTRecep: '11111111-1', RznSocRecep: 'Empresa Ltda', GiroRecep: 'Comercio', DirRecep: 'Calle 1', CmnaRecep: 'Providencia',
    });
    expect(dte.Encabezado.Totales).toMatchObject({ MntNeto: 100000, TasaIVA: '19', IVA: 19000, MntTotal: 119000 });
    expect(dte.Detalle[0]).toMatchObject({ PrcItem: 100000, MontoItem: 100000 });
    expect('Referencia' in dte).toBe(false);
  });

  it('builds a nota de crédito (61) that references and voids the original', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, {
      ...boleta,
      docType: 'nota_credito',
      reference: { docType: 'boleta', folio: 42, issueDate: '2026-11-15' },
    });
    expect(dte.Encabezado.IdDoc).toEqual({ TipoDTE: 61, Folio: 0, FchEmis: '2026-11-30' });
    expect(dte.Encabezado.Receptor).toMatchObject({ RUTRecep: '66666666-6', GiroRecep: 'Particular' });
    expect('Referencia' in dte && dte.Referencia).toEqual([{
      NroLinRef: 1, TpoDocRef: '39', FolioRef: '42', FchRef: '2026-11-15', CodRef: '1', RazonRef: 'Anula documento',
    }]);
  });
});

describe('buildOpenFacturaPayload exempt documents', () => {
  const exemptBoleta: SiiDocument = { ...boleta, docType: 'boleta_exenta', base: '0', igv: '0' };

  it('builds a boleta exenta (41) with MntExe and no IVA', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, exemptBoleta);
    expect(dte.Encabezado.IdDoc).toMatchObject({ TipoDTE: 41 });
    expect(dte.Encabezado.Totales).toEqual({ MntExe: 119000, MntTotal: 119000, TotalPeriodo: 119000, VlrPagar: 119000 });
    expect(dte.Detalle[0]).toMatchObject({ IndExe: 1, PrcItem: 119000, MontoItem: 119000 });
  });

  it('builds a factura exenta (34) with MntExe and no IVA', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, { ...factura, docType: 'factura_exenta', base: '0', igv: '0' });
    expect(dte.Encabezado.IdDoc).toMatchObject({ TipoDTE: 34, FmaPago: '1' });
    expect(dte.Encabezado.Totales).toEqual({ MntExe: 119000, MntTotal: 119000, MontoPeriodo: 119000, VlrPagar: 119000 });
    expect(dte.Detalle[0]).toMatchObject({ IndExe: 1, PrcItem: 119000 });
  });

  it('builds the credit note of an exempt document with MntExe and the exempt reference code', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, {
      ...exemptBoleta,
      docType: 'nota_credito',
      reference: { docType: 'boleta_exenta', folio: 7, issueDate: '2026-11-02' },
    });
    expect(dte.Encabezado.IdDoc).toMatchObject({ TipoDTE: 61 });
    expect(dte.Encabezado.Totales).toMatchObject({ MntExe: 119000, MntTotal: 119000 });
    expect('IVA' in dte.Encabezado.Totales).toBe(false);
    expect('Referencia' in dte && dte.Referencia).toMatchObject([{ TpoDocRef: '41', FolioRef: '7', FchRef: '2026-11-02' }]);
  });

  it('keeps the IVA of a credit note that voids a taxable document', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, {
      ...boleta,
      docType: 'nota_credito',
      reference: { docType: 'factura', folio: 9, issueDate: '2026-11-02' },
    });
    expect(dte.Encabezado.Totales).toMatchObject({ IVA: 19000 });
  });
});

describe('buildOpenFacturaPayload SII field limits', () => {
  it('truncates the receptor name and giro and the item name to the SII maximums', () => {
    const { dte } = buildOpenFacturaPayload(config.emisor, {
      ...factura,
      customerName: 'N'.repeat(150),
      customerDetails: { giro: 'G'.repeat(90), address: 'Calle 1', comuna: 'Providencia' },
      description: 'D'.repeat(200),
    });
    const receptor = dte.Encabezado.Receptor as { RznSocRecep: string; GiroRecep: string };
    expect(receptor.RznSocRecep).toHaveLength(100);
    expect(receptor.GiroRecep).toHaveLength(40);
    expect(dte.Detalle[0].NmbItem).toHaveLength(80);
  });
});

describe('mapSiiStatus', () => {
  it.each([
    ['Aceptado', 'accepted'],
    ['Aceptado con Reparo', 'accepted'],
    ['Rechazado', 'rejected'],
    ['Pendiente', 'sent'],
    [undefined, 'sent'],
    [42, 'sent'],
  ])('%s maps to %s', (estado, status) => {
    expect(mapSiiStatus(estado)).toBe(status);
  });
});

describe('createOpenFacturaProvider', () => {
  it('posts to the sandbox endpoint with apikey and idempotency headers and returns folio and files', async () => {
    const fetchMock = stubFetch(json({ TOKEN: 'tok-1', FOLIO: 42, PDF: 'cGRm', XML: 'eG1s' }));
    const result = await createOpenFacturaProvider(config).emit(boleta);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://dev-api.haulmer.com/v2/dte/document');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ apikey: API_KEY_STUB, 'Idempotency-Key': boleta.id });
    expect(result).toMatchObject({ status: 'sent', providerToken: 'tok-1', folio: 42, files: { pdf: 'cGRm', xml: 'eG1s' }, error: null });
  });

  it('uses the production base URL in production', async () => {
    const fetchMock = stubFetch(json({ TOKEN: 'tok-1', FOLIO: 1 }));
    await createOpenFacturaProvider({ ...config, environment: 'production' }).emit(boleta);
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.haulmer.com/v2/dte/document');
  });

  it('maps a validation error to rejected with the provider message', async () => {
    stubFetch(json({ error: { code: 'OF-10', message: 'Validation error' } }, 400));
    const result = await createOpenFacturaProvider(config).emit(boleta);
    expect(result).toMatchObject({ status: 'rejected', error: 'OF-10 Validation error' });
  });

  it('maps rate limits, server errors and network failures to error', async () => {
    stubFetch(json({}, 429));
    expect((await createOpenFacturaProvider(config).emit(boleta)).status).toBe('error');
    stubFetch(json({}, 503));
    expect((await createOpenFacturaProvider(config).emit(boleta)).status).toBe('error');
    stubFetch(new TypeError('fetch failed'));
    expect(await createOpenFacturaProvider(config).emit(boleta)).toMatchObject({ status: 'error', error: 'network_error' });
  });

  it('maps 401 and 403 to auth_failed, a credential problem and not a document rejection', async () => {
    for (const status of [401, 403]) {
      stubFetch(json({ error: { code: 'OF-01', message: 'bad' } }, status));
      expect(await createOpenFacturaProvider(config).emit(boleta)).toMatchObject({ status: 'error', error: AUTH_FAILED });
    }
  });

  it('recovers the document from the token of an OF-06 idempotency error', async () => {
    const fetchMock = vi.fn(async (url: unknown) => {
      const path = String(url);
      if (path.endsWith('/v2/dte/document')) return json({ error: { code: 'OF-06', message: 'used', token: 'tok-old' } }, 400);
      if (path.endsWith('/status')) return json({ estado: 'Aceptado' });
      if (path.endsWith('/json')) return json({ json: { Encabezado: { IdDoc: { Folio: 77 } } } });
      if (path.endsWith('/pdf')) return json({ pdf: 'cGRm' });
      return json({ xml: 'eG1s' });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await createOpenFacturaProvider(config).emit(boleta);
    expect(result).toMatchObject({ status: 'accepted', providerToken: 'tok-old', folio: 77, files: { pdf: 'cGRm', xml: 'eG1s' }, error: null });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('https://dev-api.haulmer.com/v2/dte/document/tok-old/status');
  });

  it('keeps an OF-06 recovery retryable when the document cannot be read back', async () => {
    stubFetch(json({ error: { code: 'OF-06', message: 'used', token: 'tok-old' } }, 400));
    expect(await createOpenFacturaProvider(config).emit(boleta)).toMatchObject({ status: 'error', error: RECOVERY_FAILED });
  });

  it('treats an OF-06 without a token as a plain rejection', async () => {
    stubFetch(json({ error: { code: 'OF-06', message: 'used' } }, 400));
    expect((await createOpenFacturaProvider(config).emit(boleta)).status).toBe('rejected');
  });

  it('exposes its environment', () => {
    expect(createOpenFacturaProvider(config).environment).toBe('sandbox');
    expect(createOpenFacturaProvider({ ...config, environment: 'production' }).environment).toBe('production');
  });

  it('never logs the api key', async () => {
    stubFetch(json({ error: { code: 'OF-01', message: 'bad' } }, 403));
    await createOpenFacturaProvider(config).emit(boleta);
    stubFetch(new TypeError('fetch failed'));
    await createOpenFacturaProvider(config).fetchStatus('tok-1');
    expect(JSON.stringify([logMock.warn.mock.calls, logMock.info.mock.calls, logMock.error.mock.calls])).not.toContain(API_KEY_STUB);
  });

  it('fetches the SII status by token', async () => {
    const fetchMock = stubFetch(json({ estado: 'Aceptado' }));
    expect(await createOpenFacturaProvider(config).fetchStatus('tok 1')).toBe('accepted');
    expect(fetchMock.mock.calls[0][0]).toBe('https://dev-api.haulmer.com/v2/dte/document/tok%201/status');
  });

  it('returns null when the status cannot be read', async () => {
    stubFetch(json({}, 500));
    expect(await createOpenFacturaProvider(config).fetchStatus('tok-1')).toBeNull();
  });
});

describe('selectProviderByCountry', () => {
  it('picks OpenFactura for Chile with credentials', () => {
    expect(selectProviderByCountry('CL', config)).toMatchObject({ country: 'CL', provider: { name: 'openfactura' } });
  });

  it('disables the Chile provider without credentials', () => {
    expect(selectProviderByCountry('CL', null)).toEqual({ country: 'CL', provider: null });
  });

  it('keeps the SUNAT provider for Peru and unknown countries', () => {
    vi.stubEnv('NUBEFACT_API_URL', '');
    vi.stubEnv('NUBEFACT_API_TOKEN', '');
    expect(selectProviderByCountry('PE', config)).toMatchObject({ country: 'PE', provider: { name: 'sandbox' } });
    expect(selectProviderByCountry('AR', null)).toMatchObject({ country: 'PE', provider: { name: 'sandbox' } });
    vi.unstubAllEnvs();
  });
});
