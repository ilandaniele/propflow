'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import type { AccountDto } from '@/lib/accounting/accounts';
import { formatCents, toCents } from '@/lib/accounting/money';
import { useAccountingRequest } from './useAccountingRequest';

interface LineDraft {
  key: number;
  accountId: string;
  debit: string;
  credit: string;
}

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const centsOf = (amount: string) => (AMOUNT.test(amount) ? toCents(amount) : 0);
const emptyLine = (key: number): LineDraft => ({ key, accountId: '', debit: '', credit: '' });

export function ManualEntryForm({ accounts, defaultDate }: { accounts: AccountDto[]; defaultDate: string }) {
  const t = useTranslations('accounting.manual');
  const { send, error, pending } = useAccountingRequest();
  const [lines, setLines] = useState<LineDraft[]>([emptyLine(0), emptyLine(1)]);
  const active = accounts.filter((account) => account.active);
  const difference = lines.reduce((sum, line) => sum + centsOf(line.debit) - centsOf(line.credit), 0);

  const update = (key: number, patch: Partial<LineDraft>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  function submit(formData: FormData) {
    send('/api/admin/accounting/entries', 'POST', {
      entryDate: formData.get('entryDate'),
      description: formData.get('description'),
      currency: formData.get('currency'),
      lines: lines.map(({ accountId, debit, credit }) => ({ accountId, debit: debit || '0', credit: credit || '0' })),
    }, () => setLines([emptyLine(0), emptyLine(1)]));
  }

  return (
    <form action={submit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_7rem]">
        <Input label={t('date')} name="entryDate" type="date" required defaultValue={defaultDate} />
        <Input label={t('description')} name="description" required maxLength={300} />
        <Input label={t('currency')} name="currency" required defaultValue="PEN" pattern="[A-Z]{3}" maxLength={3} />
      </div>
      <ul className="space-y-2">
        {lines.map((line) => (
          <li key={line.key} className="grid gap-2 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end">
            <Select aria-label={t('account')} required value={line.accountId} onChange={(e) => update(line.key, { accountId: e.target.value })}>
              <option value="">{t('account')}</option>
              {active.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
            </Select>
            <Input aria-label={t('debit')} placeholder={t('debit')} inputMode="decimal" pattern="\d{1,12}(\.\d{1,2})?" value={line.debit} onChange={(e) => update(line.key, { debit: e.target.value, credit: '' })} />
            <Input aria-label={t('credit')} placeholder={t('credit')} inputMode="decimal" pattern="\d{1,12}(\.\d{1,2})?" value={line.credit} onChange={(e) => update(line.key, { credit: e.target.value, debit: '' })} />
            <Button type="button" size="sm" variant="ghost" disabled={lines.length <= 2} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}>
              {t('removeLine')}
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" variant="secondary" onClick={() => setLines((current) => [...current, emptyLine(Math.max(...current.map((l) => l.key)) + 1)])}>
          {t('addLine')}
        </Button>
        <span className={`text-sm tabular-nums ${difference === 0 ? 'text-slate-500' : 'text-amber-700'}`}>
          {t('difference', { amount: formatCents(difference) })}
        </span>
        <Button type="submit" size="sm" loading={pending} disabled={difference !== 0} className="ml-auto">{t('submit')}</Button>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </form>
  );
}

export function DeleteEntryButton({ entryId, label }: { entryId: string; label: string }) {
  const { send, error, pending } = useAccountingRequest();
  return (
    <span className="inline-flex flex-col items-end">
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => send(`/api/admin/accounting/entries/${entryId}`, 'DELETE')}>{label}</Button>
      {error && <span className="text-xs text-red-600" role="alert">{error}</span>}
    </span>
  );
}
