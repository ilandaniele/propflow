'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { saveLateFeeSettings } from '@/app/actions/late-fees';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Input, Select } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import type { LateFeeSettings } from '@/lib/finance/late-fee-settings';
import type { LateFeeMode } from '@/lib/finance/late-fee';

const fieldValue = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));

export function LateFeeSettingsForm({ settings }: { settings: LateFeeSettings | null }) {
  const t = useTranslations('lateFees.settings');
  const [mode, setMode] = useState<LateFeeMode>(settings?.mode ?? 'rate');
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveLateFeeSettings, {});

  return (
    <Card padding="md">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <p className="text-xs text-slate-500 mb-4">{t('help')}</p>
      <form action={action} className="grid gap-4 sm:grid-cols-3">
        <Select id="late_fee_enabled" name="enabled" label={t('status')} defaultValue={String(settings?.enabled ?? false)}>
          <option value="true">{t('enabled')}</option>
          <option value="false">{t('disabled')}</option>
        </Select>
        <Select id="late_fee_mode" name="mode" label={t('mode')} value={mode} onChange={(e) => setMode(e.target.value as LateFeeMode)}>
          <option value="rate">{t('modeRate')}</option>
          <option value="fixed">{t('modeFixed')}</option>
        </Select>
        {mode === 'rate' ? (
          <Input id="late_fee_rate" name="monthly_rate_percent" type="number" step="0.01" min="0.01" max="20" required
            label={t('monthlyRate')} defaultValue={fieldValue(settings?.monthlyRatePercent)} />
        ) : (
          <Input id="late_fee_fixed" name="fixed_amount" type="number" step="0.01" min="0.01" required
            label={t('fixedAmount')} defaultValue={fieldValue(settings?.fixedAmount)} />
        )}
        <Input id="late_fee_grace" name="grace_days" type="number" step="1" min="0" max="90" required
          label={t('graceDays')} defaultValue={fieldValue(settings?.graceDays ?? 0)} />
        <Input id="late_fee_cap" name="cap_percent" type="number" step="0.01" min="0.01" max="100"
          label={t('capPercent')} hint={t('capHint')} defaultValue={fieldValue(settings?.capPercent)} />
        <div className="flex items-end gap-3">
          <Button type="submit" disabled={pending}>{t('save')}</Button>
          {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
          {'data' in state && <p className="text-sm text-emerald-600" role="status">{t('saved')}</p>}
        </div>
      </form>
    </Card>
  );
}
