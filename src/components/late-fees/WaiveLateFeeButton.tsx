'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { waiveLateFee } from '@/app/actions/late-fees';
import { Button } from '@/components/ui/Button';
import { FormDialog } from '@/components/ui/FormDialog';
import { Textarea } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';

export function WaiveLateFeeButton({ chargeId, description }: { chargeId: string; description: string }) {
  const t = useTranslations('lateFees.waive');
  const [state, action, pending] = useActionState<ActionResult, FormData>(waiveLateFee, {});

  return (
    <FormDialog title={t('title')} triggerLabel={t('trigger')}>
      <form action={action} className="space-y-4">
        <p className="text-sm text-slate-600">{description}</p>
        <input type="hidden" name="charge_id" value={chargeId} />
        <Textarea id={`waive_reason_${chargeId}`} name="reason" label={t('reason')} required minLength={3} maxLength={500} />
        {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
        {'data' in state && <p className="text-sm text-emerald-600" role="status">{t('done')}</p>}
        <Button type="submit" disabled={pending}>{t('confirm')}</Button>
      </form>
    </FormDialog>
  );
}
