'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { createServicePayment } from '@/app/actions/service-payments';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { SERVICE_TYPES } from '@/lib/finance/service-payment-entry';

type Option = { id: string; name: string };

function SubmitButton() {
  const t = useTranslations('utilities');
  const { pending } = useFormStatus();
  return <Button type="submit" loading={pending}>{pending ? t('form.saving') : t('form.create')}</Button>;
}

export function CreateServicePaymentForm({ properties, defaultMonth, today }: { properties: Option[]; defaultMonth: string; today: string }) {
  const t = useTranslations('utilities');
  const [state, action] = useActionState<ActionResult, FormData>(createServicePayment, {});

  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <Select id="service-property" label={t('form.property')} name="property_id" required defaultValue="">
        <option value="">{t('form.selectProperty')}</option>
        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
      <Select id="service-type" label={t('form.serviceType')} name="service_type" required defaultValue="luz">
        {SERVICE_TYPES.map((type) => <option key={type} value={type}>{t(`type_${type}`)}</option>)}
      </Select>
      <Input id="service-supply" label={t('form.supplyNumber')} name="supply_number" maxLength={50} />
      <Input id="service-amount" label={t('form.amount')} name="amount" type="number" step="0.01" min="0.01" required />
      <Input id="service-period" label={t('form.period')} name="period" type="month" defaultValue={defaultMonth} required />
      <Input id="service-paid-on" label={t('form.paidOn')} name="paid_on" type="date" defaultValue={today} required />
      <Input id="service-tope" label={t('form.tope')} name="tope" type="number" step="0.01" min="0.01" hint={t('form.topeHint')} />
      <div className="sm:col-span-2 flex items-center gap-3">
        <SubmitButton />
        {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
        {'data' in state && <p className="text-sm text-green-700" role="status">{t('form.created')}</p>}
      </div>
    </form>
  );
}
