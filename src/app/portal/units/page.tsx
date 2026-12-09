import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireTenant } from '@/lib/auth/guards';
import { portalProfilesFor } from '@/lib/community-roles/queries';
import { loadContractBalances } from '@/lib/finance/contract-balances';
import { limaToday } from '@/lib/document-expirations/status';
import { formatMoney } from '@/lib/finance/format-money';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

const money = (cents: number) => formatMoney(cents / 100);

export default async function DeveloperUnitsPage() {
  let ctx;
  try { ctx = await requireTenant(); } catch { redirect('/login'); }

  const [profiles, t] = await Promise.all([
    portalProfilesFor(ctx.orgId, ctx.userId),
    getTranslations('communityRoles.developer'),
  ]);
  if (!profiles.isDeveloper || profiles.tenantIds.length === 0) notFound();

  const contracts = await loadContractBalances(ctx.orgId, { tenantIds: profiles.tenantIds }, limaToday());

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-500">{t('description')}</p>
      </div>
      {contracts.length === 0 ? (
        <p className="text-sm text-slate-500">{t('empty')}</p>
      ) : (
        <div className="space-y-3">
          {contracts.map((contract) => (
            <Card key={contract.contractId} padding="md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-slate-900">{contract.propertyName} · {contract.unitLabel}</p>
                <Badge variant={contract.contractStatus === 'active' ? 'success' : 'default'}>
                  {contract.contractStatus === 'active' ? t('held') : t('released')}
                </Badge>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <div><dt className="text-xs text-slate-500">{t('charged')}</dt><dd className="tabular-nums">{money(contract.chargedCents)}</dd></div>
                <div><dt className="text-xs text-slate-500">{t('paid')}</dt><dd className="tabular-nums">{money(contract.paidCents)}</dd></div>
                <div><dt className="text-xs text-slate-500">{t('balance')}</dt><dd className="font-semibold tabular-nums">{money(contract.balanceCents)}</dd></div>
                <div><dt className="text-xs text-slate-500">{t('overdue')}</dt><dd className={`tabular-nums ${contract.overdueCents > 0 ? 'text-red-700' : 'text-slate-500'}`}>{money(contract.overdueCents)}</dd></div>
              </dl>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
