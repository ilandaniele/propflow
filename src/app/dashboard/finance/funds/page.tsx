import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { asc, eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { canStaffWrite, requireStaff } from '@/lib/auth/guards';
import { db } from '@/lib/db';
import { properties } from '@/lib/db/schema';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { FormDialog } from '@/components/ui/FormDialog';
import { formatSolesCents } from '@/lib/finance/payables/format';
import { currentMonth } from '@/lib/finance/month';
import { bpToPercent } from '@/lib/funds/fund-math';
import { FUNDS_PAGE_SIZE, listFunds } from '@/lib/funds/queries';
import { FundListSchema } from '@/lib/schemas/fund';
import { ContributionForm, CreateFundForm, DeleteFundForm, EditFundForm, FeeForm } from './FundForms';

export const metadata: Metadata = { title: 'Fondos' };
export const dynamic = 'force-dynamic';

const cellClass = 'py-2 px-4';
const moneyClass = `${cellClass} text-right whitespace-nowrap`;

export default async function FundsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  let ctx;
  try { ctx = await requireStaff('finance', 'read'); } catch { redirect('/login'); }

  const { page } = FundListSchema.parse(await searchParams);
  const t = await getTranslations('funds');
  const canWrite = canStaffWrite(ctx, 'finance');
  const now = new Date();
  const month = currentMonth(now);
  const today = now.toISOString().slice(0, 10);

  const [{ items, total }, propertyOptions] = await Promise.all([
    listFunds(ctx.orgId, page),
    db.select({ id: properties.id, name: properties.name }).from(properties)
      .where(eq(properties.orgId, ctx.orgId)).orderBy(asc(properties.name)),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / FUNDS_PAGE_SIZE));

  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t('title')}</h1>
          <p className="text-sm text-slate-500">{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/finance" className="text-sm text-brand-600 hover:underline">{t('back')}</Link>
          {canWrite && (
            <FormDialog title={t('form.createTitle')}>
              <CreateFundForm properties={propertyOptions} />
            </FormDialog>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        {items.length === 0 ? (
          <EmptyState title={t('empty.title')} description={t('empty.description')} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-slate-600">
                <th className={`${cellClass} text-left font-medium`}>{t('columns.fund')}</th>
                <th className={`${cellClass} text-left font-medium`}>{t('columns.rule')}</th>
                <th className={`${cellClass} text-right font-medium`}>{t('columns.billed')}</th>
                <th className={`${cellClass} text-right font-medium`}>{t('columns.collected')}</th>
                <th className={`${cellClass} text-right font-medium`}>{t('columns.spent')}</th>
                <th className={`${cellClass} text-right font-medium`}>{t('columns.balance')}</th>
                {canWrite && <th className={cellClass} />}
              </tr>
            </thead>
            <tbody>
              {items.map((fund) => {
                const percent = fund.percentBp === null ? null : bpToPercent(fund.percentBp);
                return (
                  <tr key={fund.id} className="border-b border-slate-50 align-top hover:bg-slate-50" data-testid="fund-row">
                    <td className={cellClass}>
                      <div className="font-medium text-slate-900">{fund.name}</div>
                      <div className="text-xs text-slate-400">{fund.propertyName}</div>
                      <Badge variant={fund.kind === 'reserve' ? 'info' : 'warning'}>{t(`kind.${fund.kind}`)}</Badge>
                    </td>
                    <td className={`${cellClass} text-slate-700`}>
                      {fund.rule === 'percent' ? t('rulePercent', { percent: percent ?? 0 }) : t('rule.installments')}
                    </td>
                    <td className={`${moneyClass} text-slate-700`}>{formatSolesCents(fund.billedCents)}</td>
                    <td className={`${moneyClass} text-slate-700`}>{formatSolesCents(fund.collectedCents)}</td>
                    <td className={`${moneyClass} text-slate-700`}>{formatSolesCents(fund.spentCents)}</td>
                    <td className={`${moneyClass} font-semibold ${fund.balanceCents < 0 ? 'text-red-600' : 'text-slate-900'}`}>
                      {formatSolesCents(fund.balanceCents)}
                    </td>
                    {canWrite && (
                      <td className={`${cellClass} flex flex-wrap gap-2 justify-end`}>
                        <FormDialog title={t(fund.rule === 'percent' ? 'form.billTitle' : 'form.levyTitle')} triggerLabel={t(fund.rule === 'percent' ? 'actions.bill' : 'actions.levy')}>
                          {fund.rule === 'percent'
                            ? <ContributionForm fundId={fund.id} month={month} today={today} />
                            : <FeeForm fundId={fund.id} month={month} />}
                        </FormDialog>
                        <FormDialog title={t('form.editTitle')} triggerLabel={t('actions.edit')}>
                          <EditFundForm fund={{ id: fund.id, name: fund.name, kind: fund.kind, rule: fund.rule, percent }} />
                        </FormDialog>
                        <FormDialog title={t('form.deleteTitle')} triggerLabel={t('actions.delete')}>
                          <DeleteFundForm fundId={fund.id} />
                        </FormDialog>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <p className="text-xs text-slate-500">{t('balanceNote')}</p>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">{page} / {totalPages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={`?page=${page - 1}`} className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50">‹</Link>}
            {page < totalPages && <Link href={`?page=${page + 1}`} className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50">›</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
