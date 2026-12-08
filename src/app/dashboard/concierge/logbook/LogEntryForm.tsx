'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { createLogEntry } from '@/app/actions/concierge';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { SHIFTS } from '@/lib/concierge/schemas';
import type { ActionResult } from '@/lib/errors';
import { FormFeedback, SubmitButton } from '../FormFeedback';

interface PropertyOption { id: string; name: string }

export function LogEntryForm({ properties, today }: { properties: PropertyOption[]; today: string }) {
  const t = useTranslations('concierge');
  const [state, action] = useActionState<ActionResult, FormData>(createLogEntry, {});

  return (
    <form action={action} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <Select label={t('shiftLabel')} id="log_shift" name="shift" required defaultValue="morning">
        {SHIFTS.map((s) => <option key={s} value={s}>{t(`shift.${s}`)}</option>)}
      </Select>
      <Input label={t('dateLabel')} id="log_date" name="entry_date" type="date" required defaultValue={today} />
      <Select label={t('propertyLabel')} id="log_property" name="property_id" defaultValue="">
        <option value="">{t('allProperties')}</option>
        {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
      <div className="sm:col-span-3">
        <Textarea label={t('bodyLabel')} id="log_body" name="body" required maxLength={2000} rows={4} placeholder={t('bodyPlaceholder')} />
      </div>
      <Input label={t('attachmentLabel')} id="log_attachment" name="attachment" type="file" hint={t('attachmentHint')} />
      <div className="sm:col-span-3 flex items-center gap-3">
        <SubmitButton label={t('logSubmit')} />
        <FormFeedback state={state} successText={t('logSaved')} />
      </div>
    </form>
  );
}
