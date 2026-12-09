'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { removeEinvoiceCredentialsAction, saveEinvoiceSettingsAction } from '@/app/actions/einvoices';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import type { ActionResult } from '@/lib/errors';
import type { EinvoiceSettingsView } from '@/lib/einvoice/settings';
import { useActionError } from './useActionError';

function SubmitButton() {
  const t = useTranslations('einvoices');
  const { pending } = useFormStatus();
  return <Button type="submit" disabled={pending}>{pending ? t('saving') : t('save')}</Button>;
}

function RemoveCredentialsForm() {
  const t = useTranslations('einvoices');
  const [state, action] = useActionState<ActionResult | null, FormData>(removeEinvoiceCredentialsAction, null);
  const errorMessage = useActionError(state);

  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm(t('removeCredentialsConfirm'))) e.preventDefault(); }}>
      <button type="submit" className="text-sm text-red-700 underline">{t('removeCredentials')}</button>
      {errorMessage && <p className="text-xs text-red-600" role="alert">{errorMessage}</p>}
      {state && !state.error && <p className="text-sm text-green-700" role="status">{t('credentialsRemoved')}</p>}
    </form>
  );
}

export function EinvoiceSettingsForm({ settings }: { settings: EinvoiceSettingsView }) {
  const t = useTranslations('einvoices');
  const [state, action] = useActionState<ActionResult | null, FormData>(saveEinvoiceSettingsAction, null);
  const [country, setCountry] = useState(settings.country);
  const sii = settings.sii;
  const [environment, setEnvironment] = useState(sii?.environment ?? 'sandbox');
  const errorMessage = useActionError(state);
  // The stored key belongs to the saved environment: another one needs its own key.
  const keyRequired = !sii || environment !== sii.environment;

  return (
    <div className="space-y-3">
      <form action={action} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Select label={t('country')} name="country" value={country} onChange={(e) => setCountry(e.target.value)} className="sm:col-span-2">
          <option value="PE">{t('countryPE')}</option>
          <option value="CL">{t('countryCL')}</option>
        </Select>
        {country === 'CL' && (
          <>
            <p className="text-sm text-slate-500 sm:col-span-2">{t('siiHint')}</p>
            <Select label={t('environment')} name="environment" value={environment} onChange={(e) => setEnvironment(e.target.value)}>
              <option value="sandbox">{t('envSandbox')}</option>
              <option value="production">{t('envProduction')}</option>
            </Select>
            <Input
              label={t('apiKey')}
              name="api_key"
              type="password"
              autoComplete="off"
              required={keyRequired}
              hint={sii ? t(keyRequired ? 'apiKeyChangeEnvironment' : 'apiKeyKeep') : undefined}
            />
            <Select
              label={t('taxTreatment')}
              name="tax_treatment"
              defaultValue={sii?.taxTreatment ?? 'exento'}
              hint={t('taxTreatmentHint')}
              className="sm:col-span-2"
            >
              <option value="exento">{t('taxExento')}</option>
              <option value="afecto">{t('taxAfecto')}</option>
            </Select>
            <Input label={t('emisorRut')} name="emisor_rut" required maxLength={12} defaultValue={sii?.emisorRut} />
            <Input label={t('emisorName')} name="emisor_name" required maxLength={100} defaultValue={sii?.emisorName} />
            <Input label={t('emisorGiro')} name="emisor_giro" required maxLength={80} defaultValue={sii?.emisorGiro} />
            <Input label={t('emisorActeco')} name="emisor_acteco" required inputMode="numeric" pattern="\d{6}" defaultValue={sii?.emisorActeco} />
            <Input label={t('emisorAddress')} name="emisor_address" required maxLength={70} defaultValue={sii?.emisorAddress} />
            <Input label={t('emisorComuna')} name="emisor_comuna" required maxLength={20} defaultValue={sii?.emisorComuna} />
            <Input label={t('emisorSucursal')} name="emisor_sucursal" inputMode="numeric" pattern="\d{0,9}" defaultValue={sii?.emisorSucursal ?? ''} />
          </>
        )}
        <div className="sm:col-span-2">
          <SubmitButton />
        </div>
        {errorMessage && <p className="text-sm text-red-600 sm:col-span-2" role="alert">{errorMessage}</p>}
        {state && !state.error && <p className="text-sm text-green-700 sm:col-span-2" role="status">{t('saved')}</p>}
      </form>
      {sii && <RemoveCredentialsForm />}
    </div>
  );
}
