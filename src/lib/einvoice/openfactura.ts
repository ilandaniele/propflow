import { log } from '@/lib/log';
import type { Amounts } from './calc';
import { GENERIC_RUT, SII_DOC_CODE, isExemptDocType, type SiiDocType, type TaxTreatment } from './chile';
import type { EmitResult, EmitStatus } from './providers';
import type { EinvoiceCustomerDetails } from '@/lib/db/schema/einvoices';

export const OPENFACTURA_BASE_URL = {
  sandbox: 'https://dev-api.haulmer.com',
  production: 'https://api.haulmer.com',
} as const;
export type OpenFacturaEnvironment = keyof typeof OPENFACTURA_BASE_URL;

const TIMEOUT_MS = 15_000;
const ANULA_DOCUMENTO = '1';

/** error value of an emit rejected for bad credentials: the document was never created. */
export const AUTH_FAILED = 'auth_failed';
/** error value when OpenFactura already has the document but its data could not be read back yet. */
export const RECOVERY_FAILED = 'recovery_failed';
const IDEMPOTENCY_USED = 'OF-06';

// SII field lengths (schema DTE_v10): longer values make the whole document fail validation.
const MAX_RECEPTOR_NAME = 100;
const MAX_RECEPTOR_GIRO = 40;
const MAX_ITEM_NAME = 80;
const cut = (text: string, max: number) => text.slice(0, max);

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
  taxTreatment: TaxTreatment;
  emisor: SiiEmisor;
}

export interface SiiReference {
  docType: Exclude<SiiDocType, 'nota_credito'>;
  folio: number;
  /** Issue date (YYYY-MM-DD) of the referenced document. */
  issueDate: string;
}

export interface SiiDocument extends Amounts {
  id: string;
  docType: SiiDocType;
  customerDocNumber: string | null;
  customerName: string;
  customerDetails: EinvoiceCustomerDetails | null;
  description: string;
  /** FchEmis, a calendar date (YYYY-MM-DD) in America/Santiago. */
  issueDate: string;
  reference?: SiiReference;
}

export function santiagoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

const optional = <T>(key: string, value: T | null) => (value ? { [key]: value } : {});

/** A credit note is exempt when the document it voids is. */
const isExempt = (doc: SiiDocument) =>
  isExemptDocType(doc.docType) || (doc.reference !== undefined && isExemptDocType(doc.reference.docType));

function boletaDte(emisor: SiiEmisor, doc: SiiDocument) {
  const total = Number(doc.total);
  const exempt = isExempt(doc);
  return {
    Encabezado: {
      IdDoc: { TipoDTE: SII_DOC_CODE[doc.docType], Folio: 0, FchEmis: doc.issueDate, IndServicio: '3' },
      Emisor: {
        RUTEmisor: emisor.rut,
        RznSocEmisor: emisor.name,
        GiroEmisor: emisor.giro,
        ...optional('CdgSIISucur', emisor.sucursal),
        DirOrigen: emisor.address,
        CmnaOrigen: emisor.comuna,
      },
      Receptor: doc.customerDocNumber
        ? { RUTRecep: doc.customerDocNumber, RznSocRecep: cut(doc.customerName, MAX_RECEPTOR_NAME) }
        : { RUTRecep: GENERIC_RUT },
      Totales: exempt
        ? { MntExe: total, MntTotal: total, TotalPeriodo: total, VlrPagar: total }
        : { MntNeto: Number(doc.base), IVA: Number(doc.igv), MntTotal: total, TotalPeriodo: total, VlrPagar: total },
    },
    Detalle: [{
      NroLinDet: 1,
      ...(exempt ? { IndExe: 1 } : {}),
      NmbItem: cut(doc.description, MAX_ITEM_NAME),
      QtyItem: 1,
      PrcItem: total,
      MontoItem: total,
    }],
  };
}

function facturaDte(emisor: SiiEmisor, doc: SiiDocument) {
  const exempt = isExempt(doc);
  const net = exempt ? Number(doc.total) : Number(doc.base);
  const total = Number(doc.total);
  const details = doc.customerDetails;
  return {
    Encabezado: {
      IdDoc: {
        TipoDTE: SII_DOC_CODE[doc.docType],
        Folio: 0,
        FchEmis: doc.issueDate,
        ...(doc.docType === 'factura' || doc.docType === 'factura_exenta' ? { FmaPago: '1' } : {}),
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
        RznSocRecep: cut(doc.customerName, MAX_RECEPTOR_NAME),
        GiroRecep: cut(details?.giro || 'Particular', MAX_RECEPTOR_GIRO),
        DirRecep: details?.address || emisor.address,
        CmnaRecep: details?.comuna || emisor.comuna,
      },
      Totales: exempt
        ? { MntExe: total, MntTotal: total, MontoPeriodo: total, VlrPagar: total }
        : { MntNeto: net, TasaIVA: '19', IVA: Number(doc.igv), MntTotal: total, MontoPeriodo: total, VlrPagar: total },
    },
    Detalle: [{
      NroLinDet: 1,
      ...(exempt ? { IndExe: 1 } : {}),
      NmbItem: cut(doc.description, MAX_ITEM_NAME),
      QtyItem: 1,
      PrcItem: net,
      MontoItem: net,
    }],
    ...(doc.reference ? {
      Referencia: [{
        NroLinRef: 1,
        TpoDocRef: String(SII_DOC_CODE[doc.reference.docType]),
        FolioRef: String(doc.reference.folio),
        FchRef: doc.reference.issueDate,
        CodRef: ANULA_DOCUMENTO,
        RazonRef: 'Anula documento',
      }],
    } : {}),
  };
}

export function buildOpenFacturaPayload(emisor: SiiEmisor, doc: SiiDocument) {
  const isBoleta = doc.docType === 'boleta' || doc.docType === 'boleta_exenta';
  return {
    response: ['FOLIO', 'PDF', 'XML'],
    dte: isBoleta ? boletaDte(emisor, doc) : facturaDte(emisor, doc),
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
  error?: { message?: string; code?: string; token?: string; details?: unknown };
}

const requestError = (e: unknown) => (e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network_error');

function describeError(body: OpenFacturaEmitResponse | null, httpStatus: number): string {
  const error = body?.error;
  if (!error) return `http_${httpStatus}`;
  return [error.code, error.message, error.details ? JSON.stringify(error.details) : null]
    .filter(Boolean).join(' ').slice(0, 500);
}

const toFolio = (value: unknown): number | null => {
  const folio = Number(value);
  return Number.isInteger(folio) && folio > 0 ? folio : null;
};

export function createOpenFacturaProvider(config: SiiConfig) {
  const baseUrl = OPENFACTURA_BASE_URL[config.environment];
  const headers = { apikey: config.apiKey, 'Content-Type': 'application/json' };

  async function getDocument(token: string, value: 'status' | 'json' | 'pdf' | 'xml'): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(`${baseUrl}/v2/dte/document/${encodeURIComponent(token)}/${value}`, {
        headers,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        log.warn('[einvoice] openfactura lookup failed', { status: response.status, value });
        return null;
      }
      return (await response.json().catch(() => null)) as Record<string, unknown> | null;
    } catch (e) {
      log.warn('[einvoice] openfactura lookup request failed', { error: requestError(e), value });
      return null;
    }
  }

  async function fetchStatus(token: string): Promise<EmitStatus | null> {
    const body = await getDocument(token, 'status');
    return body ? mapSiiStatus(body.estado) : null;
  }

  /**
   * OF-06: this Idempotency-Key already produced a document (a previous attempt timed out or its
   * result was never saved). The error carries the original token, so read the document back
   * instead of failing. Without a folio and status the retry stays possible, nothing is invented.
   */
  async function recover(token: string, id: string): Promise<EmitResult> {
    const [status, document, pdf, xml] = await Promise.all([
      fetchStatus(token), getDocument(token, 'json'), getDocument(token, 'pdf'), getDocument(token, 'xml'),
    ]);
    const idDoc = (document?.json as { Encabezado?: { IdDoc?: { Folio?: unknown } } } | undefined)?.Encabezado?.IdDoc;
    const folio = toFolio(idDoc?.Folio);
    if (!status || folio === null) {
      log.warn('[einvoice] openfactura recovery incomplete', { einvoiceId: id });
      return { status: 'error', providerResponse: null, pdfUrl: null, error: RECOVERY_FAILED };
    }
    return {
      status,
      providerResponse: { token, folio, recovered: true },
      pdfUrl: null,
      error: null,
      providerToken: token,
      folio,
      files: {
        pdf: typeof pdf?.pdf === 'string' ? pdf.pdf : undefined,
        xml: typeof xml?.xml === 'string' ? xml.xml : undefined,
      },
    };
  }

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
    if (response.status === 401 || response.status === 403) {
      log.warn('[einvoice] openfactura authentication failed', { status: response.status, einvoiceId: doc.id });
      return { status: 'error', providerResponse: null, pdfUrl: null, error: AUTH_FAILED };
    }
    if (response.status === 400 && body?.error?.code === IDEMPOTENCY_USED && typeof body.error.token === 'string') {
      return recover(body.error.token, doc.id);
    }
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

  return { name: 'openfactura' as const, environment: config.environment, emit, fetchStatus };
}

export type OpenFacturaProvider = ReturnType<typeof createOpenFacturaProvider>;
