'use client';

import { useTranslations } from 'next-intl';
import type { ActionResult } from '@/lib/errors';
import type { CustomFieldDefinition } from '@/lib/custom-fields/queries';
import { fieldInputName } from '@/lib/custom-fields/schemas';

type Field = CustomFieldDefinition & { value?: string | null };
type Props = { fields: Field[]; fieldErrors?: Record<string, string[] | undefined> };

const inputClasses = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500';

function FieldControl({ field, id }: { field: Field; id: string }) {
  const t = useTranslations('customFields');
  const name = fieldInputName(field.id);
  const value = field.value ?? '';
  switch (field.fieldType) {
    case 'boolean':
      return <input id={id} type="checkbox" name={name} defaultChecked={value === 'true'} className="rounded border-slate-300" />;
    case 'select':
      return (
        <select id={id} name={name} defaultValue={value} required={field.required} className={inputClasses}>
          <option value="">{t('selectPlaceholder')}</option>
          {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      );
    case 'number':
      return <input id={id} type="number" step="any" name={name} defaultValue={value} required={field.required} className={inputClasses} />;
    case 'date':
      return <input id={id} type="date" name={name} defaultValue={value} required={field.required} className={inputClasses} />;
    case 'text':
      return <input id={id} type="text" name={name} defaultValue={value} required={field.required} maxLength={500} className={inputClasses} />;
  }
}

export function customFieldErrors(state: ActionResult): Record<string, string[] | undefined> {
  return (state.error?.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors ?? {};
}

/** Custom field inputs for an entity's create form; renders nothing when the org has no fields. */
export function CustomFieldsFormSection({ fields, state }: { fields: CustomFieldDefinition[]; state: ActionResult }) {
  const t = useTranslations('customFields');
  if (fields.length === 0) return null;
  return (
    <fieldset className="space-y-3 border-t border-slate-100 pt-4">
      <legend className="text-sm font-medium text-slate-800">{t('formSection')}</legend>
      <CustomFieldInputs fields={fields} fieldErrors={customFieldErrors(state)} />
    </fieldset>
  );
}

/** One labelled input per custom field, named `field_<definitionId>` for `parseFieldValues`. */
export function CustomFieldInputs({ fields, fieldErrors = {} }: Props) {
  const t = useTranslations('customFields');
  return (
    <>
      {fields.map((field) => {
        const id = `custom_field_${field.id}`;
        const error = fieldErrors[field.id]?.[0];
        return (
          <div key={field.id} className="grid grid-cols-1 sm:grid-cols-3 sm:items-center gap-1 sm:gap-3">
            <label htmlFor={id} className="text-sm font-medium text-slate-600">
              {field.label}{field.required && field.fieldType !== 'boolean' && <span className="text-red-500"> *</span>}
            </label>
            <div className="sm:col-span-2">
              <FieldControl field={field} id={id} />
              {error && <p className="mt-1 text-xs text-red-600" role="alert">{t(error === 'required' ? 'errorRequired' : 'errorInvalid')}</p>}
            </div>
          </div>
        );
      })}
    </>
  );
}
