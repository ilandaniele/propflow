import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { listEinvoices, listEmittableCharges } from '@/lib/einvoice/queries';
import { getEinvoiceSettingsView } from '@/lib/einvoice/settings';
import { isValidRut, type TaxTreatment } from '@/lib/einvoice/chile';
import { isRetryable } from '@/lib/einvoice/retry';
import { EINVOICE_BUCKET } from '@/lib/einvoice/files';
import type { Country } from '@/lib/einvoice/providers';
import { getSignedUrl } from '@/lib/storage';
import { isSafeOrgScopedPath } from '@/lib/storage/path';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { EmitEinvoiceForm } from './EmitEinvoiceForm';
import { EinvoiceSettingsForm } from './EinvoiceSettingsForm';
import { CreditNoteButton } from './CreditNoteButton';
import { RetryEinvoiceButton } from './RetryEinvoiceButton';
import { formatDate } from '@/lib/format-date';

export const metadata: Metadata = { title: 'E-invoices' };
export const dynamic = 'force-dynamic';

const STATUS_BADGE: Record<string, 'default' | 'success' | 'warning' | 'danger' | 'info'> = {
  pending: 'warning',
  accepted_sandbox: 'info',
  sent: 'info',
  accepted: 'success',
  rejected: 'danger',
  error: 'danger',
};

const formatMoney = (amount: string, currency: string) => currency === 'CLP'
  ? `$ ${Number(amount).toLocaleString('es-CL', { maximumFractionDigits: 0 })}`
  : `S/ ${Number(amount).toLocaleString('es-PE', { minimumFractionDigits: 2 })}`;

const VOIDABLE_STATUSES = new Set(['sent', 'accepted']);

async function signedFileUrl(orgId: string, key: string | null): Promise<string | null> {
  if (!isSafeOrgScopedPath(key, orgId)) return null;
  return getSignedUrl(EINVOICE_BUCKET, key, 900).catch(() => null);
}

function customerDoc(country: Country, doc: string | null): string {
  if (!doc) return '';
  if (country === 'CL') return isValidRut(doc) ? doc : '';
  return /^\d{8}$/.test(doc) ? doc : '';
}

export default async function EinvoicesPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }

  const page = Math.max(1, Math.floor(Number((await searchParams).page)) || 1);
  const [t, { items, hasMore }, charges, settings] = await Promise.all([
    getTranslations('einvoices'),
    listEinvoices(ctx.orgId, page),
    listEmittableCharges(ctx.orgId),
    getEinvoiceSettingsView(ctx.orgId),
  ]);
  const country: Country = settings.country === 'CL' ? 'CL' : 'PE';
  const currency = country === 'CL' ? 'CLP' : 'PEN';
  const canEmit = country === 'PE' || settings.sii !== null;
  const files = await Promise.all(items.map(async (doc) => {
    const [pdf, xml] = await Promise.all([signedFileUrl(ctx.orgId, doc.pdfKey), signedFileUrl(ctx.orgId, doc.xmlKey)]);
    return { pdf, xml };
  }));
  const statusLabel = (status: string) => {
    const key = `status.${status}`;
    return t(key);
  };

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-500 mt-1">{t(country === 'CL' ? 'subtitleCl' : 'subtitle')}</p>
      </div>

      <Card>
        <h2 className="text-sm font-semibold text-slate-700 mb-3">{t('settingsTitle')}</h2>
        <EinvoiceSettingsForm settings={settings} />
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-slate-700 mb-3">{t('emitTitle')}</h2>
        {!canEmit ? (
          <p className="text-sm text-slate-500">{t('siiNotConfigured')}</p>
        ) : charges.length === 0 ? (
          <EmptyState title={t('noChargesTitle')} description={t('noChargesDesc')} />
        ) : (
          <EmitEinvoiceForm
            country={country}
            taxTreatment={(settings.sii?.taxTreatment ?? 'exento') as TaxTreatment}
            charges={charges.map((charge) => ({
              id: charge.id,
              label: [charge.tenantName, charge.period, formatMoney(charge.amount, currency)].filter(Boolean).join(' · '),
              customerName: charge.tenantName,
              customerDoc: customerDoc(country, charge.tenantDni),
            }))}
          />
        )}
      </Card>

      {items.length === 0 ? (
        <Card>
          <EmptyState title={t('emptyTitle')} description={t('emptyDesc')} />
        </Card>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full" aria-label={t('title')}>
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
                <th className="px-5 py-3">{t('colNumber')}</th>
                <th className="px-5 py-3 hidden sm:table-cell">{t('colCustomer')}</th>
                <th className="px-5 py-3">{t('colTotal')}</th>
                <th className="px-5 py-3 hidden md:table-cell">{t(country === 'CL' ? 'colIva' : 'colIgv')}</th>
                <th className="px-5 py-3 hidden lg:table-cell">{t('colDate')}</th>
                <th className="px-5 py-3">{t('colStatus')}</th>
                {country === 'CL' && <th className="px-5 py-3">{t('colFiles')}</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {items.map((doc, index) => (
                <tr key={doc.id}>
                  <td className="px-5 py-4 font-medium text-slate-900">
                    {doc.pdfUrl?.startsWith('https://') ? (
                      <a href={doc.pdfUrl} target="_blank" rel="noopener noreferrer" className="underline">{doc.series}-{doc.number}</a>
                    ) : `${doc.series}-${doc.number}`}
                    {doc.folio !== null && <span className="block text-xs text-slate-500">{t('colFolio')} {doc.folio}</span>}
                    {doc.docType !== 'boleta' && doc.docType !== 'factura' && <span className="block text-xs text-slate-500">{t(doc.docType)}</span>}
                  </td>
                  <td className="px-5 py-4 text-slate-500 hidden sm:table-cell">
                    {doc.customerName}{doc.customerDocNumber ? ` (${doc.customerDocNumber})` : ''}
                  </td>
                  <td className="px-5 py-4 font-semibold text-slate-900">{formatMoney(doc.total, doc.currency)}</td>
                  <td className="px-5 py-4 text-slate-500 hidden md:table-cell">{formatMoney(doc.igv, doc.currency)}</td>
                  <td className="px-5 py-4 text-slate-500 hidden lg:table-cell">{formatDate(doc.createdAt)}</td>
                  <td className="px-5 py-4">
                    <span title={doc.error ?? undefined}>
                      <Badge variant={STATUS_BADGE[doc.status] ?? 'default'}>{statusLabel(doc.status)}</Badge>
                    </span>
                    {doc.voided && <span className="ml-2"><Badge variant="default">{t('voided')}</Badge></span>}
                    {country === 'CL' && doc.error && (doc.status === 'error' || doc.status === 'rejected') && (
                      <span className="block max-w-xs truncate text-xs text-red-600">{doc.error}</span>
                    )}
                  </td>
                  {country === 'CL' && (
                    <td className="px-5 py-4 space-x-2 whitespace-nowrap">
                      {files[index].pdf && <a href={files[index].pdf} target="_blank" rel="noopener noreferrer" className="underline">{t('downloadPdf')}</a>}
                      {files[index].xml && <a href={files[index].xml} target="_blank" rel="noopener noreferrer" className="underline">{t('downloadXml')}</a>}
                      {doc.provider === 'openfactura' && isRetryable(doc) && <RetryEinvoiceButton einvoiceId={doc.id} />}
                      {doc.provider === 'openfactura' && doc.docType !== 'nota_credito' && !doc.voided && VOIDABLE_STATUSES.has(doc.status) && (
                        <CreditNoteButton einvoiceId={doc.id} />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className="flex justify-between text-sm" aria-label={t('pagination')}>
        {page > 1 ? <Link href={`/dashboard/einvoices?page=${page - 1}`} className="underline">{t('previous')}</Link> : <span />}
        {hasMore && <Link href={`/dashboard/einvoices?page=${page + 1}`} className="underline">{t('next')}</Link>}
      </nav>
    </div>
  );
}
