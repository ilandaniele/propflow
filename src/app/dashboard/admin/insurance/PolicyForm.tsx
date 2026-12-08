'use client';

import { useActionState, useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { createInsurancePolicy, updateInsurancePolicy } from '@/app/actions/insurance';
import { INSURANCE_COVERAGE_TYPES } from '@/lib/insurance/constants';
import { CURRENCIES } from '@/lib/finance/currency';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import type { PolicyRow } from '@/lib/insurance/queries';

type PropertyOption = { id: string; name: string | null };

export function PolicyForm({ properties, policy }: { properties: PropertyOption[]; policy?: PolicyRow }) {
  const t = useTranslations('insurance');
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(
    policy ? updateInsurancePolicy : createInsurancePolicy,
    null,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const prefix = policy ? `policy-${policy.id}` : 'policy-new';

  useEffect(() => {
    if (!policy && state && !state.error) formRef.current?.reset();
  }, [state, policy]);

  return (
    <form ref={formRef} action={formAction} className="grid gap-3 sm:grid-cols-2">
      {policy && <input type="hidden" name="id" value={policy.id} />}
      <Select id={`${prefix}-property`} name="property_id" label={t('form.property')} defaultValue={policy?.propertyId ?? ''} required>
        <option value="" disabled>{t('form.chooseProperty')}</option>
        {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
      </Select>
      <Input id={`${prefix}-insurer`} name="insurer" label={t('form.insurer')} defaultValue={policy?.insurer} required maxLength={120} />
      <Select id={`${prefix}-coverage`} name="coverage_type" label={t('form.coverageType')} defaultValue={policy?.coverageType ?? 'all_risk'} required>
        {INSURANCE_COVERAGE_TYPES.map((type) => <option key={type} value={type}>{t(`coverage.${type}`)}</option>)}
      </Select>
      <Input id={`${prefix}-number`} name="policy_number" label={t('form.policyNumber')} defaultValue={policy?.policyNumber} required maxLength={80} />
      <Input id={`${prefix}-start`} name="start_date" type="date" label={t('form.startDate')} defaultValue={policy?.startDate} required />
      <Input id={`${prefix}-end`} name="end_date" type="date" label={t('form.endDate')} defaultValue={policy?.endDate} required />
      <Input
        id={`${prefix}-premium`}
        name="premium_amount"
        type="number"
        min="0.01"
        step="0.01"
        label={t('form.premium')}
        defaultValue={policy?.premiumAmount}
        required
      />
      <Select id={`${prefix}-currency`} name="currency" label={t('form.currency')} defaultValue={policy?.currency ?? 'PEN'} required>
        {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </Select>
      <div className="sm:col-span-2">
        <Textarea
          id={`${prefix}-description`}
          name="coverage_description"
          label={t('form.coverageDescription')}
          defaultValue={policy?.coverageDescription ?? ''}
          rows={2}
          maxLength={1000}
        />
      </div>
      <div className="sm:col-span-2 space-y-1">
        <label htmlFor={`${prefix}-document`} className="block text-sm font-medium text-slate-700">
          {policy?.documentId ? t('form.replaceDocument') : t('form.document')}
        </label>
        <input
          id={`${prefix}-document`}
          type="file"
          name="document"
          accept="application/pdf"
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200"
        />
      </div>
      <div className="sm:col-span-2 flex items-center gap-3">
        <Button type="submit" size="sm" loading={pending}>{policy ? t('form.save') : t('form.create')}</Button>
        {state && !state.error && <p role="status" className="text-sm text-emerald-700">{t('form.saved')}</p>}
        {state?.error && <p role="alert" className="text-sm text-red-600">{actionErrorMessage(state.error)}</p>}
      </div>
    </form>
  );
}
