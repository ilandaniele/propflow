import { log } from '@/lib/log';
import type { Amounts } from './calc';
import { GENERIC_RUT, SII_DOC_CODE, type SiiDocType } from './chile';
import type { EmitResult, EmitStatus } from './providers';
import type { EinvoiceCustomerDetails } from '@/lib/db/schema/einvoices';

export const OPENFACTURA_BASE_URL = {
  sandbox: 'https://dev-api.haulmer.com',
  production: 'https://api.haulmer.com',
} as const;
export type OpenFacturaEnvironment = keyof typeof OPENFACTURA_BASE_URL;

const TIMEOUT_MS = 15_000;
const ANULA_DOCUMENTO = '1';

export interface SiiEmisor {
  rut: string;
  name: string;
  giro: string;
  acteco: string;
  address: string;
  comuna: string;
  sucursal: string | null;
}

export interface SiiConfig {
  apiKey: string;
  environment: OpenFacturaEnvironment;
  emisor: SiiEmisor;
}

export interface SiiReference {
  docType: Exclude<SiiDocType, 'nota_credito'>;
  folio: number;
  issueDate: Date;
}

export interface SiiDocument extends Amounts {
  id: string;
  docType: SiiDocType;
  customerDocNumber: string | null;
  customerName: string;
  customerDetails: EinvoiceCustomerDetails | null;
  description: string;
  issueDate: Date;
  reference?: SiiReference;
}

export function santiagoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

const optional = <T>(key: string, value: T | null) => (value ? { [key]: value } : {});

function boletaDte(emisor: SiiEmisor, doc: SiiDocument) {
  const total = Number(doc.total);
  return {
    Encabezado: {
      IdDoc: { TipoDTE: SII_DOC_CODE.boleta, Folio: 0, FchEmis: santiagoDate(doc.issueDate), IndServicio: '3' },
      Emisor: {
        RUTEmisor: emisor.rut,
        RznSocEmisor: emisor.name,
        GiroEmisor: emisor.giro,
        ...optional('CdgSIISucur', emisor.sucursal),
        DirOrigen: emisor.address,
        CmnaOrigen: emisor.comuna,
      },
      Receptor: doc.customerDocNumber
        ? { RUTRecep: doc.customerDocNumber, RznSocRecep: doc.customerName }
        : { RUTRecep: GENERIC_RUT },
      Totales: { MntNeto: Number(doc.base), IVA: Number(doc.igv), MntTotal: total, TotalPeriodo: total, VlrPagar: total },
    },
    Detalle: [{ NroLinDet: 1, NmbItem: doc.description, QtyItem: 1, PrcItem: total, MontoItem: total }],
  };
}

function facturaDte(emisor: SiiEmisor, doc: SiiDocument) {
  const net = Number(doc.base);
  const total = Number(doc.total);
  const details = doc.customerDetails;
  return {
    Encabezado: {
      IdDoc: {
        TipoDTE: SII_DOC_CODE[doc.docType],
        Folio: 0,
        FchEmis: santiagoDate(doc.issueDate),
        ...(doc.docType === 'factura' ? { FmaPago: '1' } : {}),
      },
      Emisor: {
        RUTEmisor: emisor.rut,
        RznSoc: emisor.name,
        GiroEmis: emisor.giro,
        Acteco: Number(emisor.acteco),
        DirOrigen: emisor.address,
        CmnaOrigen: emisor.comuna,
        ...optional('CdgSIISucur', emisor.sucursal),
      },
      Receptor: {
        RUTRecep: doc.customerDocNumber ?? GENERIC_RUT,
        RznSocRecep: doc.customerName,
        GiroRecep: details?.giro || 'Particular',
        DirRecep: details?.address || emisor.address,
        CmnaRecep: details?.comuna || emisor.comuna,
      },
      Totales: { MntNeto: net, TasaIVA: '19', IVA: Number(doc.igv), MntTotal: total, MontoPeriodo: total, VlrPagar: total },
    },
    Detalle: [{ NroLinDet: 1, NmbItem: doc.description, QtyItem: 1, PrcItem: net, MontoItem: net }],
    ...(doc.reference ? {
      Referencia: [{
        NroLinRef: 1,
        TpoDocRef: String(SII_DOC_CODE[doc.reference.docType]),
        FolioRef: String(doc.reference.folio),
        FchRef: santiagoDate(doc.reference.issueDate),
        CodRef: ANULA_DOCUMENTO,
        RazonRef: 'Anula documento',
      }],
    } : {}),
  };
}

export function buildOpenFacturaPayload(emisor: SiiEmisor, doc: SiiDocument) {
  return {
    response: ['FOLIO', 'PDF', 'XML'],
    dte: doc.docType === 'boleta' ? boletaDte(emisor, doc) : facturaDte(emisor, doc),
  };
}

const SII_STATUS: Record<string, EmitStatus> = {
  Aceptado: 'accepted',
  'Aceptado con Reparo': 'accepted',
  Rechazado: 'rejected',
};

export function mapSiiStatus(estado: unknown): EmitStatus {
  return typeof estado === 'string' ? SII_STATUS[estado] ?? 'sent' : 'sent';
}

interface OpenFacturaEmitResponse {
  TOKEN?: string;
  FOLIO?: number;
  PDF?: string;
  XML?: string;
  WARNING?: unknown;
  error?: { message?: string; code?: string; details?: unknown };
}

const requestError = (e: unknown) => (e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network_error');

function describeError(body: OpenFacturaEmitResponse | null, httpStatus: number): string {
  const error = body?.error;
  if (!error) return `http_${httpStatus}`;
  return [error.code, error.message, error.details ? JSON.stringify(error.details) : null]
    .filter(Boolean).join(' ').slice(0, 500);
}

export function createOpenFacturaProvider(config: SiiConfig) {
  const baseUrl = OPENFACTURA_BASE_URL[config.environment];
  const headers = { apikey: config.apiKey, 'Content-Type': 'application/json' };

  async function emit(doc: SiiDocument): Promise<EmitResult> {
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/v2/dte/document`, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': doc.id },
        body: JSON.stringify(buildOpenFacturaPayload(config.emisor, doc)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      const error = requestError(e);
      log.warn('[einvoice] openfactura request failed', { error, einvoiceId: doc.id });
      return { status: 'error', providerResponse: null, pdfUrl: null, error };
    }

    const body = (await response.json().catch(() => null)) as OpenFacturaEmitResponse | null;
    if (!response.ok || !body?.TOKEN) {
      const retryable = response.status === 429 || response.status >= 500;
      log.warn('[einvoice] openfactura rejected', { status: response.status, einvoiceId: doc.id });
      return {
        status: retryable ? 'error' : 'rejected',
        providerResponse: body?.error ? { error: body.error } : null,
        pdfUrl: null,
        error: describeError(body, response.status),
      };
    }
    return {
      status: 'sent',
      providerResponse: { token: body.TOKEN, folio: body.FOLIO ?? null, warning: body.WARNING ?? null },
      pdfUrl: null,
      error: null,
      providerToken: body.TOKEN,
      folio: body.FOLIO ?? null,
      files: { pdf: body.PDF, xml: body.XML },
    };
  }

  async function fetchStatus(token: string): Promise<EmitStatus | null> {
    try {
      const response = await fetch(`${baseUrl}/v2/dte/document/${encodeURIComponent(token)}/status`, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        log.warn('[einvoice] openfactura status failed', { status: response.status });
        return null;
      }
      const body = (await response.json().catch(() => null)) as { estado?: unknown } | null;
      return mapSiiStatus(body?.estado);
    } catch (e) {
      log.warn('[einvoice] openfactura status request failed', { error: requestError(e) });
      return null;
    }
  }

  return { name: 'openfactura' as const, emit, fetchStatus };
}

export type OpenFacturaProvider = ReturnType<typeof createOpenFacturaProvider>;
