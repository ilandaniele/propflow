'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { transferUnit } from '@/app/actions/unit-transfers';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import type { ActionResult } from '@/lib/errors';

type Props = {
  unitId: string;
  tenants: { id: string; name: string }[];
  holders: { id: string; tenantName: string; isDeveloper: boolean }[];
};

const KNOWN_ERRORS = [
  'NO_ACTIVE_CONTRACT',
  'MULTIPLE_ACTIVE_CONTRACTS',
  'NOT_DEVELOPER',
  'SAME_PARTY',
  'DELIVERY_IN_FUTURE',
  'DELIVERY_BEFORE_START',
  'DELIVERY_AFTER_END',
  'PERIOD_CLOSED',
  'TOO_MANY_CHARGES',
  'TRANSFER_HAS_PAYMENT_INTENTS',
  'TRANSFER_HAS_PAYMENTS',
  'CONFLICT',
  'VALIDATION_ERROR',
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];
const isKnownError = (code: string): code is KnownError => (KNOWN_ERRORS as readonly string[]).includes(code);

export function TransferUnitForm({ unitId, tenants, holders }: Props) {
  const t = useTranslations('unitTransfers');
  const [state, action, pending] = useActionState<ActionResult, FormData>(transferUnit, {});
  const errorCode = state.error?.code;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="unit_id" value={unitId} />
      {holders.length === 0 && <p className="text-sm text-amber-700" role="note">{t('noContract')}</p>}
      {holders.length === 1 && (
        <>
          <input type="hidden" name="contract_id" value={holders[0].id} />
          <p className="text-sm text-slate-700" role="note">
            {holders[0].isDeveloper ? t('endsContractOf', { name: holders[0].tenantName }) : t('notDeveloperHint', { name: holders[0].tenantName })}
          </p>
        </>
      )}
      {holders.length > 1 && (
        <Select id="transfer-contract" name="contract_id" label={t('contractToEnd')} defaultValue="" required>
          <option value="" disabled>{t('contractPlaceholder')}</option>
          {holders.map((holder) => (
            <option key={holder.id} value={holder.id}>{holder.tenantName}</option>
          ))}
        </Select>
      )}
      <Input id="transfer-delivery-date" name="delivery_date" type="date" label={t('deliveryDate')} required />
      <Select id="transfer-tenant" name="tenant_id" label={t('existingParty')} defaultValue="">
        <option value="">{t('newPartyOption')}</option>
        {tenants.map((tenant) => (
          <option key={tenant.id} value={tenant.id}>{tenant.name}</option>
        ))}
      </Select>
      <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3">
        <legend className="px-1 text-xs text-slate-500">{t('newPartyHint')}</legend>
        <Input id="transfer-full-name" name="full_name" label={t('fullName')} maxLength={200} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Input id="transfer-email" name="email" type="email" label={t('email')} maxLength={200} />
          <Input id="transfer-phone" name="phone" type="tel" label={t('phone')} maxLength={40} />
        </div>
      </fieldset>
      <p className="text-xs text-slate-500">{t('prorationHint')}</p>
      {errorCode && (
        <p className="text-sm text-red-600" role="alert">
          {isKnownError(errorCode) ? t(`errors.${errorCode}`) : t('errors.generic')}
        </p>
      )}
      {!state.error && 'data' in state && <p className="text-sm text-emerald-700" role="status">{t('done')}</p>}
      <Button type="submit" loading={pending}>{t('submit')}</Button>
    </form>
  );
}
