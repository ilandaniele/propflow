'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { registerPackage } from '@/app/actions/concierge';
import { Input, Select } from '@/components/ui/Input';
import type { ActionResult } from '@/lib/errors';
import { FormFeedback, SubmitButton } from './FormFeedback';

interface UnitOption { id: string; label: string; propertyName: string }

export function RegisterPackageForm({ units }: { units: UnitOption[] }) {
  const t = useTranslations('concierge');
  const [state, action] = useActionState<ActionResult, FormData>(registerPackage, {});

  return (
    <form action={action} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      <Select label={t('unitLabel')} id="package_unit" name="unit_id" required defaultValue="">
        <option value="" disabled>{t('unitPlaceholder')}</option>
        {units.map((u) => <option key={u.id} value={u.id}>{u.propertyName} · {u.label}</option>)}
      </Select>
      <Input label={t('carrierLabel')} id="package_carrier" name="carrier" required maxLength={80} placeholder={t('carrierPlaceholder')} />
      <Input label={t('descriptionLabel')} id="package_description" name="description" maxLength={300} />
      <Input label={t('photoLabel')} id="package_photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" />
      <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-3">
        <SubmitButton label={t('registerSubmit')} />
        <FormFeedback state={state} successText={t('registered')} />
      </div>
    </form>
  );
}
