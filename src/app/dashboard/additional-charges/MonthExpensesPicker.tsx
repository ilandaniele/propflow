'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { loadMonthExpenses } from '@/app/actions/common-charge-inputs';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { centsToAmount } from '@/lib/finance/common-charge-split';
import { sumCents, type ExpenseCategoryTotal, type MonthExpenseBreakdown } from '@/lib/finance/common-expense-breakdown';
import { BASE_CURRENCY } from '@/lib/finance/currency';
import { formatAmount } from '@/lib/finance/month';
import { Button } from '@/components/ui/Button';

const money = (cents: number) => formatAmount(BASE_CURRENCY, cents / 100);
const keyOf = (category: ExpenseCategoryTotal) => category.categoryId ?? 'none';

type Props = { propertyId: string; month: string; onTotal: (amount: string) => void };

export function MonthExpensesPicker({ propertyId, month, onTotal }: Props) {
  const t = useTranslations('commonCharges.expenses');
  const [breakdown, setBreakdown] = useState<MonthExpenseBreakdown | null>(null);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<NonNullable<ActionResult['error']> | null>(null);
  const [pending, startTransition] = useTransition();

  const applySelection = (categories: ExpenseCategoryTotal[], skip: ReadonlySet<string>) => {
    const cents = sumCents(categories.filter((category) => !skip.has(keyOf(category))));
    onTotal(cents > 0 ? centsToAmount(cents) : '');
  };

  const load = () => {
    startTransition(async () => {
      const result = await loadMonthExpenses({ property_id: propertyId, month });
      setError(result.error ?? null);
      setBreakdown(result.data ?? null);
      setExcluded(new Set());
      if (result.data) applySelection(result.data.categories, new Set());
    });
  };

  const toggle = (category: ExpenseCategoryTotal) => {
    if (!breakdown) return;
    const next = new Set(excluded);
    if (next.has(keyOf(category))) next.delete(keyOf(category));
    else next.add(keyOf(category));
    setExcluded(next);
    applySelection(breakdown.categories, next);
  };

  const selectedCents = breakdown ? sumCents(breakdown.categories.filter((category) => !excluded.has(keyOf(category)))) : 0;

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="secondary" size="sm" loading={pending} onClick={load}>{t('load')}</Button>
        <p className="text-xs text-slate-500">{t('hint')}</p>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{actionErrorMessage(error)}</p>}
      {breakdown && breakdown.categories.length === 0 && <p className="text-sm text-slate-600">{t('empty')}</p>}
      {breakdown && breakdown.categories.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="sr-only">{t('title')}</legend>
          {breakdown.categories.map((category) => (
            <label key={keyOf(category)} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={!excluded.has(keyOf(category))} onChange={() => toggle(category)} />
              <span className="flex-1">{category.name ?? t('uncategorized')}</span>
              <span className="tabular-nums text-slate-900">{money(category.cents)}</span>
            </label>
          ))}
          <p role="status" className="pt-1 text-sm font-medium text-slate-900">{t('selectedTotal', { amount: money(selectedCents) })}</p>
        </fieldset>
      )}
      {breakdown && breakdown.foreignCount > 0 && <p className="text-xs text-amber-700">{t('foreign', { count: breakdown.foreignCount })}</p>}
    </div>
  );
}
