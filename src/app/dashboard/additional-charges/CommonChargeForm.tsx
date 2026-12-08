'use client';

import { useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import {
  confirmCommonCharge,
  previewCommonCharge,
  type CommonChargePreview,
} from '@/app/actions/common-charges';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import type { CommonChargeInput } from '@/lib/schemas/common-charge';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { CommonChargePreviewTable } from './CommonChargePreviewTable';
import { MonthExpensesPicker } from './MonthExpensesPicker';

type PropertyOption = { id: string; name: string };
type ActionError = NonNullable<ActionResult['error']>;

const RESETS_TOTAL: ReadonlySet<keyof CommonChargeInput> = new Set(['property_id', 'month']);

const emptyInput = (propertyId: string, month: string): CommonChargeInput => ({
  property_id: propertyId,
  description: '',
  total_amount: '',
  method: 'equal',
  month,
  due_date: '',
});

export function CommonChargeForm({ properties, defaultMonth }: { properties: PropertyOption[]; defaultMonth: string }) {
  const t = useTranslations('commonCharges');
  const formId = useId();
  const [input, setInput] = useState<CommonChargeInput>(() => emptyInput(properties[0].id, defaultMonth));
  const [preview, setPreview] = useState<CommonChargePreview | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [done, setDone] = useState<{ created: number; billedAmount: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const update = (field: keyof CommonChargeInput) => (event: { target: { value: string } }) => {
    setInput((current) => ({ ...current, [field]: event.target.value, ...(RESETS_TOTAL.has(field) && { total_amount: '' }) }));
    setPreview(null);
    setError(null);
    setDone(null);
  };

  const errorText = (actionError: ActionError) => {
    if (actionError.code === 'MISSING_AREA') {
      const { unitLabels } = actionError.details as { unitLabels: string[] };
      return t('errors.missingArea', { units: unitLabels.join(', ') });
    }
    const known: Record<string, string> = {
      NO_UNITS: t('errors.noUnits'),
      INVALID_TOTAL: t('errors.invalidTotal'),
      DUPLICATE: t('errors.duplicate'),
      NOTHING_TO_BILL: t('errors.nothingToBill'),
    };
    return known[actionError.code] ?? actionErrorMessage(actionError);
  };

  const runPreview = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const result = await previewCommonCharge(input);
      setError(result.error ?? null);
      setPreview(result.data ?? null);
    });
  };

  const runConfirm = () => {
    startTransition(async () => {
      const result = await confirmCommonCharge(input);
      setError(result.error ?? null);
      if (result.data) {
        setDone(result.data);
        setPreview(null);
        setInput(emptyInput(input.property_id, input.month));
      }
    });
  };

  return (
    <div className="space-y-4">
      <form onSubmit={runPreview} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end">
        <Select id={`${formId}-property`} label={t('property')} value={input.property_id} onChange={update('property_id')} required>
          {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
        </Select>
        <Input id={`${formId}-description`} label={t('description')} placeholder={t('descriptionPlaceholder')} value={input.description} onChange={update('description')} maxLength={120} required />
        <Input id={`${formId}-total`} label={t('total')} type="number" inputMode="decimal" min="0.01" step="0.01" value={String(input.total_amount)} onChange={update('total_amount')} required />
        <Select id={`${formId}-method`} label={t('method')} value={input.method} onChange={update('method')}>
          <option value="equal">{t('methodEqual')}</option>
          <option value="area">{t('methodArea')}</option>
        </Select>
        <Input id={`${formId}-month`} label={t('month')} type="month" value={input.month} onChange={update('month')} required />
        <Input id={`${formId}-due`} label={t('dueDate')} type="date" value={input.due_date} onChange={update('due_date')} required />
        <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm" loading={pending && !preview}>{t('preview')}</Button>
          <p className="text-xs text-slate-500">{t('roundingHint')}</p>
        </div>
      </form>
      <MonthExpensesPicker
        key={`${input.property_id}-${input.month}`}
        propertyId={input.property_id}
        month={input.month}
        onTotal={(value) => update('total_amount')({ target: { value } })}
      />

      {error && <p role="alert" className="text-sm text-red-600">{errorText(error)}</p>}
      {done && <p role="status" className="text-sm text-green-700">{t('done', { created: done.created, amount: done.billedAmount })}</p>}

      {preview && (
        <div className="space-y-3">
          <CommonChargePreviewTable preview={preview} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" loading={pending} onClick={runConfirm}>{t('confirm')}</Button>
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setPreview(null)}>{t('cancel')}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
