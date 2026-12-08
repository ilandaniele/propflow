import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { ChargeBreakdownQuerySchema } from '@/lib/schemas/charge-breakdown';
import { chargeBreakdown, unitOptions } from '@/lib/finance/charge-breakdown-query';
import { propertyOptions } from '@/lib/finance/profitability-query';
import { MONTH_KEYS } from '@/lib/finance/charge-breakdown';
import { conceptLabel } from '@/lib/finance/charge-breakdown-csv';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';

export const metadata: Metadata = { title: 'Charge breakdown' };

const AMOUNT = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatCell = (value: number) => (value === 0 ? '—' : AMOUNT.format(value));

export default async function ChargeBreakdownPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }

  const parsed = ChargeBreakdownQuerySchema.safeParse(await searchParams);
  const { year, property_id: propertyId, unit_id: unitId } = parsed.success ? parsed.data : ChargeBreakdownQuerySchema.parse({});
  const [report, properties, units, t] = await Promise.all([
    chargeBreakdown(ctx.orgId, { year, propertyId, unitId }),
    propertyOptions(ctx.orgId),
    unitOptions(ctx.orgId),
    getTranslations('chargeBreakdown'),
  ]);

  const visibleUnits = propertyId ? units.filter((unit) => unit.propertyId === propertyId) : units;
  const query = (nextYear: number) => {
    const params = new URLSearchParams({ year: String(nextYear) });
    if (propertyId) params.set('property_id', propertyId);
    if (unitId) params.set('unit_id', unitId);
    return `?${params}`;
  };
  const labels = { rent: t('rent'), noConcept: t('noConcept') };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
          <p className="text-sm text-slate-500 mt-1">{t('subtitle')}</p>
        </div>
        <a href={`/api/admin/reports/charge-breakdown${query(year)}`} className="inline-flex items-center rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700">
          {t('exportCsv')}
        </a>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <nav aria-label={t('yearNav')} className="flex items-center gap-3 text-sm">
          <Link href={query(year - 1)} className="text-slate-600 underline">{year - 1}</Link>
          <span className="font-semibold text-slate-900 tabular-nums">{year}</span>
          <Link href={query(year + 1)} className="text-slate-600 underline">{year + 1}</Link>
        </nav>
        <form method="get" className="flex flex-wrap items-center gap-2 text-sm">
          <input type="hidden" name="year" value={year} />
          <label htmlFor="breakdown-property" className="text-slate-600">{t('property')}</label>
          <select id="breakdown-property" name="property_id" defaultValue={propertyId ?? ''} className="rounded-lg border border-slate-300 px-2 py-1.5">
            <option value="">{t('allProperties')}</option>
            {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
          </select>
          <label htmlFor="breakdown-unit" className="text-slate-600">{t('unit')}</label>
          <select id="breakdown-unit" name="unit_id" defaultValue={unitId ?? ''} className="rounded-lg border border-slate-300 px-2 py-1.5">
            <option value="">{t('allUnits')}</option>
            {visibleUnits.map((unit) => (
              <option key={unit.id} value={unit.id}>{propertyId ? unit.label : `${unit.propertyName} · ${unit.label}`}</option>
            ))}
          </select>
          <button type="submit" className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50">{t('apply')}</button>
        </form>
      </div>

      {report.rows.length === 0 ? (
        <Card><EmptyState title={t('emptyTitle')} description={t('emptyDesc')} /></Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200">
                  <th scope="col" className="sticky left-0 bg-white py-2 pr-4 font-medium">{t('concept')}</th>
                  {MONTH_KEYS.map((key) => <th key={key} scope="col" className="py-2 px-2 font-medium text-right">{t(`months.${key}`)}</th>)}
                  <th scope="col" className="py-2 pl-3 font-medium text-right">{t('total')}</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.concept} className="border-b border-slate-100">
                    <th scope="row" className="sticky left-0 bg-white py-2 pr-4 text-left font-normal text-slate-900 whitespace-nowrap">{conceptLabel(row.concept, labels)}</th>
                    {row.months.map((value, index) => (
                      <td key={MONTH_KEYS[index]} className={`py-2 px-2 text-right tabular-nums ${value === 0 ? 'text-slate-300' : 'text-slate-700'}`}>{formatCell(value)}</td>
                    ))}
                    <td className="py-2 pl-3 text-right tabular-nums font-medium text-slate-900">{AMOUNT.format(row.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-slate-300 font-semibold text-slate-900">
                  <th scope="row" className="sticky left-0 bg-white py-2 pr-4 text-left">{t('total')}</th>
                  {report.monthTotals.map((value, index) => (
                    <td key={MONTH_KEYS[index]} className="py-2 px-2 text-right tabular-nums">{formatCell(value)}</td>
                  ))}
                  <td className="py-2 pl-3 text-right tabular-nums">{AMOUNT.format(report.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
      <p className="text-xs text-slate-500">{t('note')}</p>
    </div>
  );
}
