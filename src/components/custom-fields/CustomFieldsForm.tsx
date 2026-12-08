'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { saveCustomFieldValues } from '@/app/actions/custom-fields';
import { Button } from '@/components/ui/Button';
import type { ActionResult } from '@/lib/errors';
import type { CustomFieldWithValue } from '@/lib/custom-fields/queries';
import type { CustomFieldEntityType } from '@/lib/custom-fields/schemas';
import { CustomFieldInputs, customFieldErrors } from './CustomFieldInputs';

type Props = { entityType: CustomFieldEntityType; entityId: string; fields: CustomFieldWithValue[] };

export function CustomFieldsForm({ entityType, entityId, fields }: Props) {
  const t = useTranslations('customFields');
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveCustomFieldValues, {});

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="entity_type" value={entityType} />
      <input type="hidden" name="entity_id" value={entityId} />
      <CustomFieldInputs fields={fields} fieldErrors={customFieldErrors(state)} />
      <div className="flex items-center justify-end gap-3">
        {state.error && <span className="text-sm text-red-600" role="alert">{t('errorSave')}</span>}
        {'data' in state && <span className="text-sm text-emerald-600" role="status">{t('saved')}</span>}
        <Button type="submit" loading={pending}>{t('save')}</Button>
      </div>
    </form>
  );
}
