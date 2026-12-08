import { getTranslations } from 'next-intl/server';
import { getRentCollectedByUnit, type RentCollectedFilter } from '@/lib/dashboard/rent-collected';
import { Card } from '@/components/ui/Card';

const money = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2 })}`;

/** Collected amount per unit for the filter's month/property; sums to the panel KPI. */
export async function RentCollectedByUnit({ orgId, filter }: { orgId: string; filter: RentCollectedFilter }) {
  const [t, rows] = await Promise.all([getTranslations('rentCollected'), getRentCollectedByUnit(orgId, filter)]);
  const total = rows.reduce((sum, row) => sum + row.collected, 0);
  return (
    <section id="rent-collected-units">
      <h2 className="text-sm font-semibold text-slate-500 uppercase tracking-wide mb-3">{t('title', { month: filter.month })}</h2>
      <Card>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200">
              <th className="py-2 pr-4 font-medium">{t('property')}</th>
              <th className="py-2 pr-4 font-medium">{t('colUnit')}</th>
              <th className="py-2 font-medium text-right">{t('colCollected')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.unitId} className="border-b border-slate-100">
                <td className="py-2 pr-4 text-slate-600">{row.propertyName}</td>
                <td className="py-2 pr-4 text-slate-900">{row.unitLabel}</td>
                <td className="py-2 text-right tabular-nums text-slate-900">{money(row.collected)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold text-slate-900">
              <th scope="row" colSpan={2} className="py-3 pr-4 text-left">{t('total')}</th>
              <td className="py-3 text-right tabular-nums">{money(total)}</td>
            </tr>
          </tfoot>
        </table>
      </Card>
    </section>
  );
}
