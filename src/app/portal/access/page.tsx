import { getTranslations } from 'next-intl/server';
import { requireTenant } from '@/lib/auth/guards';
import { Card } from '@/components/ui/Card';
import { QrCode } from '@/components/access-control/QrCode';
import { AutoRefresh } from '@/components/access-control/AutoRefresh';
import { AccessEntryList } from '@/components/access-control/AccessEntryList';
import { isContractActiveOn } from '@/lib/access-control/evaluate';
import { findResidentContract, listAccessEntries } from '@/lib/access-control/queries';
import { ACCESS_TOKEN_TTL_MS, encodeAccessToken } from '@/lib/access-control/token';
import { limaToday } from '@/lib/document-expirations/status';
import { env } from '@/lib/env';

const REFRESH_MS = ACCESS_TOKEN_TTL_MS / 4;

export default async function PortalAccessPage() {
  const ctx = await requireTenant();
  const t = await getTranslations('accessControl');
  const contract = await findResidentContract(ctx.orgId, ctx.userId);

  if (!contract || !isContractActiveOn(contract, limaToday())) {
    return (
      <div className="p-4 pb-20 sm:pb-4 space-y-4">
        <h1 className="text-xl font-semibold text-slate-900">{t('portalTitle')}</h1>
        <p className="text-sm text-slate-500">{t('noActiveContract')}</p>
      </div>
    );
  }

  const token = encodeAccessToken(ctx.orgId, contract.contractId);
  const verifyUrl = `${env.NEXT_PUBLIC_SITE_URL}/dashboard/concierge/access?code=${encodeURIComponent(token)}`;
  const entries = await listAccessEntries(ctx.orgId, { contractId: contract.contractId });

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <AutoRefresh everyMs={REFRESH_MS} />
      <h1 className="text-xl font-semibold text-slate-900">{t('portalTitle')}</h1>

      <Card padding="md" className="flex flex-col items-center gap-3 text-center">
        <p className="text-sm font-medium text-slate-800">{contract.tenantName} · {contract.unitLabel}</p>
        <QrCode value={verifyUrl} label={t('qrLabel')} />
        <p className="text-sm text-slate-500">{t('qrHint', { minutes: ACCESS_TOKEN_TTL_MS / 60_000 })}</p>
      </Card>

      <Card padding="md" className="space-y-3">
        <h2 className="text-base font-medium text-slate-800">{t('myEntriesTitle')}</h2>
        <AccessEntryList entries={entries} showResident={false} />
      </Card>
    </div>
  );
}
