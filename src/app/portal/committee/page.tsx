import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireTenant } from '@/lib/auth/guards';
import { committeePropertiesFor } from '@/lib/community-roles/queries';
import { loadCommitteeReport } from '@/lib/community-roles/report';
import { yearMonth } from '@/lib/bulk-import/fields';
import { limaToday } from '@/lib/document-expirations/status';
import { formatMoney } from '@/lib/finance/format-money';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { AssemblyHeader } from '@/components/assemblies/AssemblyHeader';
import { AgendaResults } from '@/components/assemblies/AgendaResults';

interface Props {
  searchParams: Promise<{ property?: string; month?: string }>;
}

const money = (cents: number) => formatMoney(cents / 100);

export default async function CommitteePage({ searchParams }: Props) {
  let ctx;
  try { ctx = await requireTenant(); } catch { redirect('/login'); }

  const [query, committeeProperties, t] = await Promise.all([
    searchParams,
    committeePropertiesFor(ctx.orgId, ctx.userId),
    getTranslations('communityRoles.committee'),
  ]);
  if (committeeProperties.length === 0) notFound();

  const property = committeeProperties.find((candidate) => candidate.id === query.property) ?? committeeProperties[0];
  const today = limaToday();
  const month = yearMonth.safeParse(query.month).data ?? today.slice(0, 7);
  const report = await loadCommitteeReport(ctx.orgId, property.id, month, today);

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-500">{t('readOnly')}</p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-2">
        <label className="text-xs text-slate-600">
          {t('property')}
          <select name="property" defaultValue={property.id} className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
            {committeeProperties.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-600">
          {t('month')}
          <input type="month" name="month" defaultValue={month} className="mt-1 block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" />
        </label>
        <Button type="submit" size="sm" variant="secondary">{t('apply')}</Button>
      </form>

      <Card>
        <CardHeader><CardTitle>{t('collections')}</CardTitle></CardHeader>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div><dt className="text-xs text-slate-500">{t('totalBalance')}</dt><dd className="font-semibold text-slate-900">{money(report.totals.balanceCents)}</dd></div>
          <div><dt className="text-xs text-slate-500">{t('totalOverdue')}</dt><dd className="font-semibold text-red-700">{money(report.totals.overdueCents)}</dd></div>
          <div><dt className="text-xs text-slate-500">{t('unitsInArrears')}</dt><dd className="font-semibold text-slate-900">{report.totals.unitsInArrears}</dd></div>
        </dl>
        {report.units.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">{t('noUnits')}</p>
        ) : (
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="py-1 font-medium">{t('unit')}</th>
                <th className="py-1 text-right font-medium">{t('balance')}</th>
                <th className="py-1 text-right font-medium">{t('overdue')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.units.map((unit) => (
                <tr key={unit.unitId}>
                  <td className="py-1.5 text-slate-800">{unit.unitLabel}</td>
                  <td className="py-1.5 text-right tabular-nums">{money(unit.balanceCents)}</td>
                  <td className={`py-1.5 text-right tabular-nums ${unit.overdueCents > 0 ? 'text-red-700' : 'text-slate-500'}`}>{money(unit.overdueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {report.formerOccupantsDebtCents > 0 && (
          <p className="mt-3 flex justify-between border-t border-slate-100 pt-3 text-sm">
            <span className="text-slate-700">{t('formerOccupantsDebt')}</span>
            <span className="tabular-nums text-red-700">{money(report.formerOccupantsDebtCents)}</span>
          </p>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('commonExpenses', { month })}</CardTitle></CardHeader>
        {report.expenses.categories.length === 0 ? (
          <p className="text-sm text-slate-500">{t('noExpenses')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {report.expenses.categories.map((category) => (
              <li key={category.categoryId ?? 'none'} className="flex justify-between py-1.5">
                <span className="text-slate-700">{category.name ?? t('uncategorized')}</span>
                <span className="tabular-nums">{money(category.cents)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader><CardTitle>{t('funds')}</CardTitle></CardHeader>
        {report.funds.length === 0 ? (
          <p className="text-sm text-slate-500">{t('noFunds')}</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {report.funds.map((fund) => (
              <li key={fund.id} className="flex justify-between py-1.5">
                <span className="text-slate-700">{fund.name}</span>
                <span className="tabular-nums">{money(fund.balanceCents)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">{t('assemblies')}</h2>
        {report.assemblies.length === 0 ? (
          <p className="text-sm text-slate-500">{t('noAssemblies')}</p>
        ) : (
          report.assemblies.map((assembly) => (
            <Card key={assembly.id} padding="md">
              <AssemblyHeader assembly={assembly} />
              <div className="mt-3 space-y-3">
                {assembly.agenda.map((item, index) => <AgendaResults key={item.id} item={item} index={index} />)}
              </div>
            </Card>
          ))
        )}
      </section>
    </div>
  );
}
