'use client';

import { createContext, useActionState, useContext, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { approvePayments } from '@/app/actions/payments';
import { Button } from '@/components/ui/Button';
import type { ActionResult } from '@/lib/errors';

interface Selection {
  selected: ReadonlySet<string>;
  toggle: (paymentId: string) => void;
  setAll: (paymentIds: string[]) => void;
  clear: () => void;
}

const SelectionContext = createContext<Selection | null>(null);

function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (!selection) throw new Error('PaymentSelectionProvider missing');
  return selection;
}

export function PaymentSelectionProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const selection: Selection = {
    selected,
    toggle: (paymentId) => setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(paymentId)) next.add(paymentId);
      return next;
    }),
    setAll: (paymentIds) => setSelected(new Set(paymentIds)),
    clear: () => setSelected(new Set()),
  };

  return (
    <SelectionContext.Provider value={selection}>
      {children}
      <BulkApproveBar />
    </SelectionContext.Provider>
  );
}

export function PaymentRowCheckbox({ paymentId }: { paymentId: string }) {
  const t = useTranslations('payments.bulk');
  const { selected, toggle } = useSelection();
  return (
    <input
      type="checkbox"
      aria-label={t('selectRow')}
      checked={selected.has(paymentId)}
      onChange={() => toggle(paymentId)}
      className="h-4 w-4 rounded border-slate-300"
    />
  );
}

export function SelectAllPendingCheckbox({ paymentIds }: { paymentIds: string[] }) {
  const t = useTranslations('payments.bulk');
  const { selected, setAll, clear } = useSelection();
  const allSelected = paymentIds.length > 0 && paymentIds.every((id) => selected.has(id));
  return (
    <input
      type="checkbox"
      aria-label={t('selectAllPending')}
      checked={allSelected}
      disabled={paymentIds.length === 0}
      onChange={() => (allSelected ? clear() : setAll(paymentIds))}
      className="h-4 w-4 rounded border-slate-300"
    />
  );
}

function ApproveSelectedButton() {
  const t = useTranslations('payments.bulk');
  const { pending } = useFormStatus();
  return <Button type="submit" size="sm" loading={pending}>{pending ? t('approving') : t('approveSelected')}</Button>;
}

function BulkApproveBar() {
  const t = useTranslations('payments.bulk');
  const { selected, clear } = useSelection();
  const [state, action] = useActionState<ActionResult, FormData>(async (prev, formData) => {
    const result = await approvePayments(prev, formData);
    if (result.error === undefined) clear();
    return result;
  }, {});

  if (selected.size === 0) return null;

  return (
    <form
      action={action}
      className="sticky bottom-4 z-10 mt-4 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-lg"
    >
      {[...selected].map((id) => <input key={id} type="hidden" name="payment_ids" value={id} />)}
      <span className="text-sm font-medium text-slate-700">{t('selected', { count: selected.size })}</span>
      <div className="flex items-center gap-2">
        {state.error && <span role="alert" className="text-xs text-red-600">{state.error.message}</span>}
        <Button type="button" variant="ghost" size="sm" onClick={clear}>{t('clear')}</Button>
        <ApproveSelectedButton />
      </div>
    </form>
  );
}
