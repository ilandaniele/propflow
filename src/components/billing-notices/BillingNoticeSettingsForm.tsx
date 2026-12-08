'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { saveBillingNoticeSettings } from '@/app/actions/billing-notices';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { MAX_DUE_REMINDER_DAYS } from '@/lib/notifications/billing-notice-plan';
import type { ActionResult } from '@/lib/errors';

export function BillingNoticeSettingsForm({ enabled, dueReminderDays }: { enabled: boolean; dueReminderDays: number }) {
  const t = useTranslations('billingNotices.settings');
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveBillingNoticeSettings, {});
  return (
    <Card padding="md">
      <form action={action} className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-slate-900">{t('title')}</p>
          <p className="text-xs text-slate-500">{t('help')}</p>
        </div>
        <label className="flex w-full items-center gap-2 text-sm text-slate-700">
          <input type="hidden" name="enabled" value="false" />
          <input type="checkbox" name="enabled" value="true" defaultChecked={enabled} />
          {t('enabledLabel')}
        </label>
        <p className="w-full text-xs text-slate-500">{t('enabledHelp')}</p>
        <div className="w-32">
          <Input
            id="dueReminderDays"
            name="dueReminderDays"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_DUE_REMINDER_DAYS}
            defaultValue={dueReminderDays}
            label={t('daysLabel')}
            required
          />
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>{t('save')}</Button>
        {state.error && <p className="w-full text-sm text-red-600" role="alert">{state.error.message}</p>}
        {'data' in state &&<p className="w-full text-sm text-emerald-700" role="status">{t('saved')}</p>}
      </form>
    </Card>
  );
}
