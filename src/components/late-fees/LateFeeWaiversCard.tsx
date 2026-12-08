import { getTranslations } from 'next-intl/server';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { formatDate } from '@/lib/format-date';
import type { listLateFeeWaivers } from '@/lib/finance/late-fee-waivers';

type Waiver = Awaited<ReturnType<typeof listLateFeeWaivers>>[number];

export async function LateFeeWaiversCard({ waivers }: { waivers: Waiver[] }) {
  if (waivers.length === 0) return null;
  const t = await getTranslations('lateFees');
  return (
    <Card>
      <CardHeader><CardTitle>{t('waivers.title')}</CardTitle></CardHeader>
      <div className="divide-y divide-slate-100">
        {waivers.map((w) => (
          <div key={w.id} className="py-3 flex items-center justify-between text-sm">
            <div>
              <p className="font-medium text-slate-900">{w.description}</p>
              <p className="text-xs text-slate-500">{t('waivers.by', { name: w.waivedByName ?? '—', date: formatDate(w.waivedAt) })}</p>
              <p className="text-xs text-slate-400">{w.reason}</p>
            </div>
            <span className="font-medium text-slate-400 line-through">S/ {Number(w.amount).toLocaleString('es-PE', { minimumFractionDigits: 2 })}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
