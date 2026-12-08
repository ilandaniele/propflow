'use client';

import { useId } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/Input';

export type BookingRulesDefaults = { fee: string; deposit: string; cancelHours: number; monthlyLimit: number | null };

const NEW_SPACE: BookingRulesDefaults = { fee: '0.00', deposit: '0.00', cancelHours: 24, monthlyLimit: null };

export function BookingRulesFields({ defaults = NEW_SPACE }: { defaults?: BookingRulesDefaults }) {
  const t = useTranslations('amenities.form');
  const id = useId();

  return (
    <>
      <Input id={`${id}-fee`} name="fee" type="number" min={0} max={100000} step="0.01" defaultValue={defaults.fee} label={t('fee')} />
      <Input id={`${id}-deposit`} name="deposit" type="number" min={0} max={100000} step="0.01" defaultValue={defaults.deposit} label={t('deposit')} />
      <Input id={`${id}-cancel`} name="cancel_hours" type="number" min={0} max={720} defaultValue={defaults.cancelHours} label={t('cancelHours')} />
      <Input id={`${id}-limit`} name="monthly_limit" type="number" min={1} max={31} defaultValue={defaults.monthlyLimit ?? ''} label={t('monthlyLimit')} />
    </>
  );
}
