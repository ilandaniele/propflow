import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { AccountCreateForm, SeedTemplateForm } from '@/components/accounting/AccountForms';
import { AccountsTable, JournalTable, LedgerTable, TrialBalanceTable } from '@/components/accounting/BookTables';
import { ManualEntryForm } from '@/components/accounting/ManualEntryForm';
import { allAccounts } from '@/lib/accounting/accounts';
import { journalPage, ledgerPage, trialBalance } from '@/lib/accounting/books';
import { syncJournal } from '@/lib/accounting/sync';
import { requireStaff } from '@/lib/auth/guards';
import { canAccess } from '@/lib/auth/permissions';
import { PeriodSchema } from '@/lib/period-close/schemas';

const TABS = ['journal', 'ledger', 'trial-balance', 'accounts'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL = { journal: 'journal', ledger: 'ledger', 'trial-balance': 'trialBalance', accounts: 'accounts' } as const;
const PAGE_SIZE = 50;

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

const QuerySchema = z.object({
  period: PeriodSchema.catch(currentMonth),
  tab: z.enum(TABS).catch('journal'),
  page: z.coerce.number().int().min(1).max(10_000).catch(1),
  accountId: z.string().uuid().optional().catch(undefined),
});

type Query = z.infer<typeof QuerySchema>;

function hrefFor(query: Query, patch: Partial<Query>): string {
  const next = { ...query, ...patch };
  const params = new URLSearchParams({ period: next.period, tab: next.tab, page: String(next.page) });
  if (next.accountId) params.set('accountId', next.accountId);
  return `/dashboard/finance/accounting?${params}`;
}

async function bookData(orgId: string, query: Query) {
  if (query.tab === 'journal') return { tab: 'journal' as const, page: await journalPage(orgId, query.period, query.page, PAGE_SIZE) };
  if (query.tab === 'ledger') return { tab: 'ledger' as const, page: await ledgerPage(orgId, query.period, query.accountId, query.page, PAGE_SIZE) };
  if (query.tab === 'trial-balance') return { tab: 'trial-balance' as const, rows: await trialBalance(orgId, query.period) };
  return { tab: 'accounts' as const };
}

export default async function AccountingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaff('finance', 'read');
  const t = await getTranslations('accounting');
  const query = QuerySchema.parse(await searchParams);
  const canWrite = canAccess(ctx.staffRole, 'finance', 'write');

  const sync = await syncJournal(ctx.orgId, query.period);
  const [accounts, data] = await Promise.all([allAccounts(ctx.orgId), bookData(ctx.orgId, query)]);
  const periodOpen = sync.status !== 'closed';
  const paged = data.tab === 'journal' || data.tab === 'ledger' ? data.page : null;
  const isEmpty = (paged && paged.items.length === 0) || (data.tab === 'trial-balance' && data.rows.length === 0);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-600 mt-1">{t('subtitle')}</p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-3">
        <input type="hidden" name="tab" value={query.tab} />
        <div className="space-y-1">
          <label htmlFor="accounting-period" className="block text-sm font-medium text-slate-700">{t('periodLabel')}</label>
          <input id="accounting-period" type="month" name="period" required defaultValue={query.period} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        </div>
        {query.tab === 'ledger' && (
          <select name="accountId" defaultValue={query.accountId ?? ''} aria-label={t('columns.account')} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
            <option value="">{t('allAccounts')}</option>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
          </select>
        )}
        <button type="submit" className="px-4 py-2 text-sm font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50">{t('show')}</button>
        {query.tab !== 'accounts' && (
          <a href={`/api/admin/accounting/export?month=${query.period}&book=${query.tab}`} className="px-4 py-2 text-sm font-medium text-brand-600 hover:underline">{t('exportCsv')}</a>
        )}
      </form>

      {!periodOpen && <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">{t('periodClosed')}</p>}
      {sync.status === 'missing_accounts' && <p className="rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800" role="status">{t('missingAccounts')}</p>}

      <nav className="flex gap-1 border-b border-slate-200 overflow-x-auto" aria-label={t('title')}>
        {TABS.map((tab: Tab) => (
          <Link
            key={tab}
            href={hrefFor(query, { tab, page: 1 })}
            aria-current={tab === query.tab ? 'page' : undefined}
            className={`px-4 py-2 text-sm whitespace-nowrap border-b-2 -mb-px ${tab === query.tab ? 'border-brand-600 text-brand-700 font-medium' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
          >
            {t(`tabs.${TAB_LABEL[tab]}`)}
          </Link>
        ))}
      </nav>

      {data.tab === 'journal' && canWrite && periodOpen && (
        <Card padding="md">
          <h2 className="text-base font-medium text-slate-800 mb-4">{t('manual.title')}</h2>
          <ManualEntryForm accounts={accounts} defaultDate={`${query.period}-01`} />
        </Card>
      )}

      {data.tab === 'accounts' && canWrite && (
        <Card padding="md" className="space-y-6">
          <AccountCreateForm />
          <SeedTemplateForm />
        </Card>
      )}

      {data.tab === 'accounts' && (accounts.length === 0
        ? <EmptyState title={t('accounts.emptyTitle')} description={t('accounts.emptyDesc')} />
        : <Card padding="none"><AccountsTable accounts={accounts} canWrite={canWrite} /></Card>)}

      {isEmpty && <EmptyState title={t('emptyTitle')} description={t('emptyDesc')} />}

      {!isEmpty && data.tab === 'journal' && <Card padding="none"><JournalTable lines={data.page.items} canDelete={canWrite && periodOpen} /></Card>}
      {!isEmpty && data.tab === 'ledger' && <Card padding="none"><LedgerTable rows={data.page.items} /></Card>}
      {!isEmpty && data.tab === 'trial-balance' && <Card padding="none"><TrialBalanceTable rows={data.rows} /></Card>}

      {paged && (paged.page > 1 || paged.hasMore) && (
        <div className="flex items-center justify-between text-sm">
          {paged.page > 1 ? <Link href={hrefFor(query, { page: paged.page - 1 })} className="text-brand-600 hover:underline">{t('previous')}</Link> : <span />}
          <span className="text-slate-500">{t('pageLabel', { page: paged.page })}</span>
          {paged.hasMore ? <Link href={hrefFor(query, { page: paged.page + 1 })} className="text-brand-600 hover:underline">{t('next')}</Link> : <span />}
        </div>
      )}
    </div>
  );
}
