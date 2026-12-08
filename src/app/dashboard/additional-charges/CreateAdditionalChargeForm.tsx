'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { createAdditionalCharge } from '@/app/actions/additional-charges';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';

export interface ChargeContractOption {
  id: string;
  propertyName: string | null;
  unitLabel: string | null;
  tenantName: string | null;
}

export interface ChargeConceptOption {
  id: string;
  description: string;
}

function SubmitButton() {
  const t = useTranslations('additionalCharges.form');
  const { pending } = useFormStatus();
  return <Button type="submit" loading={pending}>{pending ? t('saving') : t('create')}</Button>;
}

const contractLabel = (c: ChargeContractOption) =>
  [[c.propertyName, c.unitLabel].filter(Boolean).join(' · '), c.tenantName].filter(Boolean).join(' — ');

export function CreateAdditionalChargeForm({ contracts, concepts, defaultMonth, today }: {
  contracts: ChargeContractOption[];
  concepts: ChargeConceptOption[];
  defaultMonth: string;
  today: string;
}) {
  const t = useTranslations('additionalCharges.form');
  const [state, action] = useActionState<ActionResult, FormData>(createAdditionalCharge, {});

  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Select id="charge-contract" label={t('unit')} name="contract_id" required defaultValue="">
          <option value="">{t('selectUnit')}</option>
          {contracts.map((c) => <option key={c.id} value={c.id}>{contractLabel(c)}</option>)}
        </Select>
      </div>
      <Select id="charge-concept" label={t('concept')} name="concept_id" defaultValue="">
        <option value="">{t('none')}</option>
        {concepts.map((c) => <option key={c.id} value={c.id}>{c.description}</option>)}
      </Select>
      <Input id="charge-description" label={t('description')} name="description" maxLength={500} hint={t('descriptionHint')} />
      <Input id="charge-amount" label={t('amount')} name="amount" type="number" step="0.01" min="0.01" required />
      <Input id="charge-period" label={t('period')} name="period" type="month" defaultValue={defaultMonth} required />
      <Input id="charge-due" label={t('dueDate')} name="due_date" type="date" defaultValue={today} required />
      <div className="sm:col-span-2 flex items-center gap-3">
        <SubmitButton />
        {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
        {'data' in state && <p className="text-sm text-green-700" role="status">{t('created')}</p>}
      </div>
    </form>
  );
}
