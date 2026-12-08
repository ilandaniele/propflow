import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { closingCents, type JournalLineRow, type LedgerRow, type TrialBalanceRow } from '@/lib/accounting/journal';
import { formatCents } from '@/lib/accounting/money';
import type { AccountDto } from '@/lib/accounting/accounts';
import { AccountRowActions } from './AccountForms';
import { DeleteEntryButton } from './ManualEntryForm';

const TH = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-slate-500';
const TD = 'px-3 py-2 text-sm text-slate-700';
const NUM = `${TD} text-right tabular-nums`;

function Table({ head, children, foot }: { head: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-100">
        <thead className="bg-slate-50"><tr>{head}</tr></thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
        {foot && <tfoot className="bg-slate-50 font-medium">{foot}</tfoot>}
      </table>
    </div>
  );
}

const sum = <T,>(rows: T[], pick: (row: T) => number) => rows.reduce((total, row) => total + pick(row), 0);

export async function JournalTable({ lines, canDelete }: { lines: Array<JournalLineRow & { entryNo: number }>; canDelete: boolean }) {
  const t = await getTranslations('accounting');
  return (
    <Table
      head={<>
        <th className={TH}>{t('columns.entryNo')}</th><th className={TH}>{t('columns.date')}</th><th className={TH}>{t('columns.account')}</th>
        <th className={TH}>{t('columns.description')}</th><th className={`${TH} text-right`}>{t('columns.debit')}</th>
        <th className={`${TH} text-right`}>{t('columns.credit')}</th><th className={TH}>{t('columns.source')}</th>
      </>}
    >
      {lines.map((line, index) => {
        const firstOfEntry = index === 0 || lines[index - 1].entryId !== line.entryId;
        return (
          <tr key={`${line.entryId}-${index}`} className={firstOfEntry ? 'border-t-2 border-slate-200' : undefined}>
            <td className={`${TD} tabular-nums`}>{firstOfEntry ? line.entryNo : ''}</td>
            <td className={`${TD} tabular-nums whitespace-nowrap`}>{firstOfEntry ? line.entryDate : ''}</td>
            <td className={TD}><span className="tabular-nums">{line.accountCode}</span> <span className="text-slate-500">{line.accountName}</span></td>
            <td className={TD}>{firstOfEntry ? line.description : ''}</td>
            <td className={NUM}>{line.debitCents ? formatCents(line.debitCents) : ''}</td>
            <td className={NUM}>{line.creditCents ? formatCents(line.creditCents) : ''}</td>
            <td className={TD}>
              {firstOfEntry && <span className="text-xs text-slate-500">{t(`sources.${line.sourceType as 'payment' | 'expense' | 'manual'}`)} · {line.currency}</span>}
              {firstOfEntry && canDelete && line.sourceType === 'manual' && <DeleteEntryButton entryId={line.entryId} label={t('deleteEntry')} />}
            </td>
          </tr>
        );
      })}
    </Table>
  );
}

export async function LedgerTable({ rows }: { rows: LedgerRow[] }) {
  const t = await getTranslations('accounting');
  return (
    <Table
      head={<>
        <th className={TH}>{t('columns.account')}</th><th className={TH}>{t('columns.date')}</th><th className={TH}>{t('columns.description')}</th>
        <th className={`${TH} text-right`}>{t('columns.debit')}</th><th className={`${TH} text-right`}>{t('columns.credit')}</th>
        <th className={`${TH} text-right`}>{t('columns.balance')}</th><th className={TH}>{t('columns.currency')}</th>
      </>}
    >
      {rows.map((row, index) => (
        <tr key={`${row.entryId}-${index}`}>
          <td className={TD}><span className="tabular-nums">{row.accountCode}</span> <span className="text-slate-500">{row.accountName}</span></td>
          <td className={`${TD} tabular-nums whitespace-nowrap`}>{row.entryDate}</td>
          <td className={TD}>{row.description}</td>
          <td className={NUM}>{row.debitCents ? formatCents(row.debitCents) : ''}</td>
          <td className={NUM}>{row.creditCents ? formatCents(row.creditCents) : ''}</td>
          <td className={NUM}>{formatCents(row.balanceCents)}</td>
          <td className={TD}>{row.currency}</td>
        </tr>
      ))}
    </Table>
  );
}

export async function TrialBalanceTable({ rows }: { rows: TrialBalanceRow[] }) {
  const t = await getTranslations('accounting');
  const debitBalance = (row: TrialBalanceRow) => Math.max(closingCents(row), 0);
  const creditBalance = (row: TrialBalanceRow) => Math.max(-closingCents(row), 0);
  const currencies = [...new Set(rows.map((row) => row.currency))];
  return (
    <Table
      head={<>
        <th className={TH}>{t('columns.account')}</th><th className={TH}>{t('columns.currency')}</th>
        <th className={`${TH} text-right`}>{t('columns.opening')}</th><th className={`${TH} text-right`}>{t('columns.debit')}</th>
        <th className={`${TH} text-right`}>{t('columns.credit')}</th><th className={`${TH} text-right`}>{t('columns.closingDebit')}</th>
        <th className={`${TH} text-right`}>{t('columns.closingCredit')}</th>
      </>}
      foot={currencies.map((currency) => {
        const group = rows.filter((row) => row.currency === currency);
        return (
          <tr key={currency}>
            <td className={TD}>{t('totals')}</td><td className={TD}>{currency}</td>
            <td className={NUM}>{formatCents(sum(group, (row) => row.openingCents))}</td>
            <td className={NUM}>{formatCents(sum(group, (row) => row.debitCents))}</td>
            <td className={NUM}>{formatCents(sum(group, (row) => row.creditCents))}</td>
            <td className={NUM}>{formatCents(sum(group, debitBalance))}</td>
            <td className={NUM}>{formatCents(sum(group, creditBalance))}</td>
          </tr>
        );
      })}
    >
      {rows.map((row) => (
        <tr key={`${row.accountCode}-${row.currency}`}>
          <td className={TD}><span className="tabular-nums">{row.accountCode}</span> <span className="text-slate-500">{row.accountName}</span></td>
          <td className={TD}>{row.currency}</td>
          <td className={NUM}>{formatCents(row.openingCents)}</td>
          <td className={NUM}>{formatCents(row.debitCents)}</td>
          <td className={NUM}>{formatCents(row.creditCents)}</td>
          <td className={NUM}>{formatCents(debitBalance(row))}</td>
          <td className={NUM}>{formatCents(creditBalance(row))}</td>
        </tr>
      ))}
    </Table>
  );
}

export async function AccountsTable({ accounts, canWrite }: { accounts: AccountDto[]; canWrite: boolean }) {
  const t = await getTranslations('accounting');
  return (
    <Table
      head={<>
        <th className={TH}>{t('accounts.code')}</th><th className={TH}>{t('accounts.name')}</th><th className={TH}>{t('accounts.type')}</th>
        <th className={TH}>{t('accounts.role')}</th><th className={TH}>{t('accounts.status')}</th>{canWrite && <th className={TH} />}
      </>}
    >
      {accounts.map((account) => (
        <tr key={account.id} className={account.active ? undefined : 'opacity-60'}>
          <td className={`${TD} tabular-nums`}>{account.code}</td>
          <td className={TD}>{account.name}</td>
          <td className={TD}>{t(`accounts.types.${account.type as 'asset'}`)}</td>
          <td className={TD}>{account.postingRole ? t(`accounts.roles.${account.postingRole as 'cash'}`) : '—'}</td>
          <td className={TD}>{account.active ? t('accounts.active') : t('accounts.inactive')}</td>
          {canWrite && <td className={`${TD} text-right`}><AccountRowActions account={account} /></td>}
        </tr>
      ))}
    </Table>
  );
}
