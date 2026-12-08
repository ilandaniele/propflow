'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { createPayment } from '@/app/actions/payments';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import type { ActionResult } from '@/lib/errors';

function SubmitButton() {
  const t = useTranslations('payments');
  const { pending } = useFormStatus();
  return <Button type="submit" loading={pending} size="sm">{pending ? t('createPayment.creating') : t('record')}</Button>;
}

export interface PaymentContractOption {
  id: string;
  tenantName: string | null;
  unitLabel: string | null;
}

export function CreatePaymentForm({ contracts }: { contracts: PaymentContractOption[] }) {
  const t = useTranslations('payments');
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState<ActionResult, FormData>(createPayment, {});

  if (state.data !== undefined && open) setOpen(false);

  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('record')}</Button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" role="dialog" aria-modal="true" aria-label={t('record')}>
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-4">{t('record')}</h2>
            <form action={action} className="space-y-4">
              <Select label={t('createPayment.contractLabel')} name="contract_id" required defaultValue="">
                <option value="">{t('createPayment.selectContract')}</option>
                {contracts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.tenantName ?? '—'}{c.unitLabel ? ` — ${c.unitLabel}` : ''}
                  </option>
                ))}
              </Select>
              <div className="grid grid-cols-2 gap-3">
                <Input label={t('amount')} name="amount" type="number" min="0" step="0.01" required />
                <Input label={t('paidAt')} name="paid_at" type="date" required />
              </div>
              <Select label={t('method')} name="method" defaultValue="transfer">
                <option value="cash">{t('method_options.cash')}</option>
                <option value="transfer">{t('method_options.transfer')}</option>
                <option value="card">{t('method_options.card')}</option>
                <option value="other">{t('method_options.other')}</option>
              </Select>
              <Input label={t('reference')} name="reference" maxLength={500} />
              <Input label={t('createPayment.proofLabel')} name="proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" />
              {state.error && (
                <p role="alert" className="text-sm text-red-600">{state.error.message}</p>
              )}
              <div className="flex gap-2 pt-1">
                <SubmitButton />
                <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>{t('createPayment.cancel')}</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
