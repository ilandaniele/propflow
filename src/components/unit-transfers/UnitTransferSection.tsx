import { getTranslations } from 'next-intl/server';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { formatDate } from '@/lib/format-date';
import type { listUnitTransfers } from '@/lib/unit-transfers/queries';
import { TransferUnitForm } from './TransferUnitForm';

type Props = {
  unitId: string;
  tenants: { id: string; name: string }[];
  holders: { id: string; tenantName: string; isDeveloper: boolean }[];
  transfers: Awaited<ReturnType<typeof listUnitTransfers>>;
};

export async function UnitTransferSection({ unitId, tenants, holders, transfers }: Props) {
  const t = await getTranslations('unitTransfers');

  return (
    <div className="space-y-4 p-4">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
        </CardHeader>
        <p className="mb-4 text-sm text-slate-500">{t('subtitle')}</p>
        <TransferUnitForm unitId={unitId} tenants={tenants} holders={holders} />
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('history')}</CardTitle>
        </CardHeader>
        {transfers.length === 0 ? (
          <p className="text-sm text-slate-400">{t('historyEmpty')}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {transfers.map((transfer) => (
              <li key={transfer.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="text-slate-900">{t('historyRow', { from: transfer.fromName, to: transfer.toName })}</span>
                <span className="text-slate-500 tabular-nums">{formatDate(transfer.deliveryDate)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
