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
import { formatMoney } from '@/lib/finance/currency';
import { currentMonth, shiftMonth } from '@/lib/finance/month';
import { formatDate } from '@/lib/format-date';
import { PAYROLL_PAGE_SIZE, listCollaborators, payrollTotalsByProperty, type CollaboratorRow } from '@/lib/payroll/queries';
import { PayrollPageSchema } from '@/lib/schemas/payroll';
import {
  CreateCollaboratorForm,
  DeleteRecordForm,
  EditCollaboratorForm,
  ReceiptLink,
  RecordPayrollForm,
  ToggleActiveForm,
} from './PayrollForms';

export const metadata: Metadata = { title: 'Remuneraciones' };
export const dynamic = 'force-dynamic';

const cellClass = 'py-2 px-4';
const moneyClass = `${cellClass} text-right whitespace-nowrap`;
const pagerClass = 'px-3 py-1.5 border border-slate-300 rounded-md text-slate-700 hover:bg-slate-50';

const money = (currency: string, amount: string) => formatMoney(currency, Number(amount));

async function RecordCell({ row }: { row: CollaboratorRow }) {
  const t = await getTranslations('payroll');
  if (!row.recordId || !row.totalAmount) return <span className="text-slate-400">{t('notRecorded')}</span>;
  return (
    <div className="space-y-0.5">
      <div className="font-semibold text-slate-900">{money(row.currency, row.totalAmount)}</div>
      <div className="text-xs text-slate-500">
        {t('breakdown', {
          gross: money(row.currency, row.grossAmount ?? '0'),
          bonuses: money(row.currency, row.bonuses ?? '0'),
          deductions: money(row.currency, row.deductions ?? '0'),
        })}
      </div>
      <div className="text-xs text-slate-500">{row.paidOn ? t('paidOn', { date: formatDate(row.paidOn) }) : t('unpaid')}</div>
      {Boolean(row.hasReceipt) && <ReceiptLink recordId={row.recordId} />}
    </div>
  );
}

export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  let ctx;
  try { ctx = await requireStaff('finance', 'read'); } catch { redirect('/login'); }

  const params = PayrollPageSchema.parse(await searchParams);
  const month = params.month ?? currentMonth(new Date());
  const { page } = params;
  const t = await getTranslations('payroll');
  const canWrite = canStaffWrite(ctx, 'finance');

  const [{ items, total }, totals, propertyOptions] = await Promise.all([
    listCollaborators(ctx.orgId, month, page),
    payrollTotalsByProperty(ctx.orgId, month),
    canWrite
      ? db.select({ id: properties.id, name: properties.name }).from(properties).where(eq(properties.orgId, ctx.orgId)).orderBy(asc(properties.name))
      : Promise.resolve([]),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / PAYROLL_PAGE_SIZE));
  const pageHref = (target: { month?: string; page?: number }) => `?month=${target.month ?? month}&page=${target.page ?? 1}`;

  return (
    <div className="max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{t('title')}</h1>
          <p className="text-sm text-slate-500">{t('subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/finance" className="text-sm text-brand-600 hover:underline">{t('back')}</Link>
          {canWrite && (
            <FormDialog title={t('form.createTitle')} triggerLabel={t('actions.add')}>
              <CreateCollaboratorForm properties={propertyOptions} />
            </FormDialog>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 text-sm">
        <Link href={pageHref({ month: shiftMonth(month, -1) })} className={pagerClass} aria-label={t('previousMonth')}>‹</Link>
        <span className="font-medium text-slate-900 tabular-nums" data-testid="payroll-month">{month}</span>
        <Link href={pageHref({ month: shiftMonth(month, 1) })} className={pagerClass} aria-label={t('nextMonth')}>›</Link>
      </div>

      <section className="bg-white border border-slate-200 rounded-xl p-4">
        <h2 className="text-sm font-semibold text-slate-700">{t('totalsTitle', { month })}</h2>
        {totals.length === 0 ? (
          <p className="text-sm text-slate-500 mt-1">{t('totalsEmpty')}</p>
        ) : (
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            {totals.map((row) => (
              <li key={`${row.propertyName}-${row.currency}`} className="flex justify-between gap-4" data-testid="payroll-total">
                <span className="text-slate-600">{row.propertyName}</span>
                <span className="font-semibold text-slate-900 tabular-nums">{formatMoney(row.currency, Number(row.cents) / 100)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500 mt-2">{t('totalsNote')}</p>
      </section>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        {items.length === 0 ? (
          <EmptyState title={t('empty.title')} description={t('empty.description')} />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-slate-600">
                <th className={`${cellClass} text-left font-medium`}>{t('columns.collaborator')}</th>
                <th className={`${cellClass} text-right font-medium`}>{t('columns.baseSalary')}</th>
                <th className={`${cellClass} text-left font-medium`}>{t('columns.month')}</th>
                {canWrite && <th className={cellClass} />}
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} className="border-b border-slate-50 align-top hover:bg-slate-50" data-testid="collaborator-row">
                  <td className={cellClass}>
                    <div className="font-medium text-slate-900">{row.fullName}</div>
                    <div className="text-xs text-slate-500">{row.position}{row.documentNumber ? ` · ${row.documentNumber}` : ''}</div>
                    <div className="text-xs text-slate-400">{row.propertyName} · {t('since', { date: formatDate(row.startDate) })}</div>
                    {!row.active && <Badge variant="default">{t('inactive')}</Badge>}
                  </td>
                  <td className={`${moneyClass} text-slate-700`}>{money(row.currency, row.baseSalary)}</td>
                  <td className={cellClass}><RecordCell row={row} /></td>
                  {canWrite && (
                    <td className={`${cellClass} flex flex-wrap gap-2 justify-end items-center`}>
                      {row.active && (
                        <FormDialog title={t('form.recordTitle', { name: row.fullName })} triggerLabel={t(row.recordId ? 'actions.editRecord' : 'actions.record')}>
                          <RecordPayrollForm
                            collaboratorId={row.id}
                            month={month}
                            baseSalary={row.baseSalary}
                            record={row.recordId && row.grossAmount ? {
                              grossAmount: row.grossAmount,
                              bonuses: row.bonuses ?? '',
                              deductions: row.deductions ?? '',
                              paidOn: row.paidOn,
                            } : null}
                          />
                        </FormDialog>
                      )}
                      <FormDialog title={t('form.editTitle')} triggerLabel={t('actions.edit')}>
                        <EditCollaboratorForm collaborator={{
                          id: row.id,
                          fullName: row.fullName,
                          position: row.position,
                          documentNumber: row.documentNumber,
                          startDate: row.startDate,
                          baseSalary: row.baseSalary,
                          currency: row.currency,
                        }} />
                      </FormDialog>
                      {row.recordId && <DeleteRecordForm recordId={row.recordId} />}
                      <ToggleActiveForm collaboratorId={row.id} active={row.active} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-400">{page} / {totalPages}</span>
          <div className="flex gap-2">
            {page > 1 && <Link href={pageHref({ page: page - 1 })} className={pagerClass}>‹</Link>}
            {page < totalPages && <Link href={pageHref({ page: page + 1 })} className={pagerClass}>›</Link>}
          </div>
        </div>
      )}
    </div>
  );
}
