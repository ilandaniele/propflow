import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { listPolicies } from '@/lib/insurance/queries';
import { orgPropertyOptions } from '@/lib/amenities/amenities';
import { expiryStatus, limaToday } from '@/lib/document-expirations/status';
import { formatMoney } from '@/lib/finance/currency';
import { formatDate } from '@/lib/format-date';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Badge } from '@/components/ui/Badge';
import { PolicyForm } from './PolicyForm';
import { ArchiveToggle } from './ArchiveToggle';
import { PolicyDocumentButton } from './PolicyDocumentButton';

export const metadata: Metadata = { title: 'Building insurance' };

const STATUS_VARIANT = { expired: 'danger', soon: 'warning', ok: 'success' } as const;

export default async function InsurancePage() {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }
  const [rows, properties, t] = await Promise.all([
    listPolicies(ctx.orgId),
    orgPropertyOptions(ctx.orgId),
    getTranslations('insurance'),
  ]);
  const today = limaToday();

  return (
    <div className="space-y-6 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-500 mt-1">{t('subtitle')}</p>
      </div>

      <Card>
        <CardHeader><CardTitle>{t('newTitle')}</CardTitle></CardHeader>
        <PolicyForm properties={properties} />
      </Card>

      {rows.length === 0 ? (
        <Card><EmptyState title={t('emptyTitle')} description={t('emptyDesc')} /></Card>
      ) : (
        <ul className="space-y-3">
          {rows.map((policy) => {
            const archived = policy.archivedAt !== null;
            const status = expiryStatus(policy.endDate, today);
            return (
              <li key={policy.id} className={`bg-white rounded-xl border border-slate-200 p-4 ${archived ? 'opacity-60' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-slate-900">
                      {policy.propertyName}
                      {archived
                        ? <span className="ml-2 text-xs font-medium text-slate-500">{t('archived')}</span>
                        : <Badge variant={STATUS_VARIANT[status]} className="ml-2">{t(`status.${status}`)}</Badge>}
                    </p>
                    <p className="text-sm text-slate-600">
                      {policy.insurer} · {t(`coverage.${policy.coverageType}`)} · {t('policyNumber', { number: policy.policyNumber })}
                    </p>
                    <p className="text-sm text-slate-500 tabular-nums">
                      {t('period', { start: formatDate(policy.startDate), end: formatDate(policy.endDate) })}
                      {' · '}
                      {t('premium', { amount: formatMoney(policy.currency, Number(policy.premiumAmount)) })}
                    </p>
                    {policy.coverageDescription && <p className="text-sm text-slate-500">{policy.coverageDescription}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {policy.documentId && <PolicyDocumentButton documentId={policy.documentId} />}
                    <ArchiveToggle id={policy.id} archived={archived} />
                  </div>
                </div>
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-slate-700">{t('edit')}</summary>
                  <div className="mt-3">
                    <PolicyForm properties={properties} policy={policy} />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
