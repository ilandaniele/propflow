'use client';

import { useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { loadUnitAreas, updateUnitAreas } from '@/app/actions/common-charge-inputs';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Input';

type PropertyOption = { id: string; name: string };
type AreaRow = { unitId: string; label: string; area: string; savedArea: string };

const areaOf = (area: string) => (area.trim() === '' ? null : Number(area));
const isChanged = (row: AreaRow) => areaOf(row.area) !== areaOf(row.savedArea);

export function UnitAreaEditor({ properties }: { properties: PropertyOption[] }) {
  const t = useTranslations('commonCharges.areas');
  const formId = useId();
  const [propertyId, setPropertyId] = useState(properties[0].id);
  const [rows, setRows] = useState<AreaRow[] | null>(null);
  const [error, setError] = useState<NonNullable<ActionResult['error']> | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();

  const selectProperty = (nextPropertyId: string) => {
    setPropertyId(nextPropertyId);
    setRows(null);
    setSaved(null);
    setError(null);
  };

  const load = () => {
    setSaved(null);
    startTransition(async () => {
      const result = await loadUnitAreas({ property_id: propertyId });
      setError(result.error ?? null);
      setRows(result.data?.map((unit) => ({ unitId: unit.unitId, label: unit.label, area: unit.areaM2 ?? '', savedArea: unit.areaM2 ?? '' })) ?? null);
    });
  };

  const setArea = (unitId: string, area: string) => {
    setSaved(null);
    setRows((current) => current?.map((row) => (row.unitId === unitId ? { ...row, area } : row)) ?? null);
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rows) return;
    const changed = rows.filter(isChanged);
    if (changed.length === 0) {
      setSaved(0);
      return;
    }
    startTransition(async () => {
      const result = await updateUnitAreas({
        property_id: propertyId,
        units: changed.map((row) => ({ unit_id: row.unitId, area_m2: areaOf(row.area) })),
      });
      setError(result.error ?? null);
      setSaved(result.data?.saved ?? null);
      if (result.data) {
        const submitted = new Map(changed.map((row) => [row.unitId, row.area]));
        setRows((current) => current?.map((row) => (submitted.has(row.unitId) ? { ...row, savedArea: submitted.get(row.unitId)! } : row)) ?? null);
      }
    });
  };

  return (
    <details className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-medium text-slate-900">{t('title')}</summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs text-slate-500">{t('hint')}</p>
        <div className="flex flex-wrap items-end gap-3">
          <Select id={`${formId}-property`} label={t('property')} value={propertyId} onChange={(event) => selectProperty(event.target.value)}>
            {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
          </Select>
          <Button type="button" variant="secondary" size="sm" loading={pending && !rows} onClick={load}>{t('load')}</Button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{actionErrorMessage(error)}</p>}
        {rows && rows.length === 0 && <p className="text-sm text-slate-600">{t('empty')}</p>}
        {rows && rows.length > 0 && (
          <form onSubmit={save} className="space-y-3">
            <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm" aria-label={t('title')}>
                <thead className="sticky top-0 bg-slate-50">
                  <tr className="border-b border-slate-200">
                    <th scope="col" className="text-left px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('colUnit')}</th>
                    <th scope="col" className="text-right px-4 py-2 text-xs font-semibold text-slate-500 uppercase tracking-wide">{t('colArea')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((row) => (
                    <tr key={row.unitId}>
                      <td className="px-4 py-2 font-medium text-slate-900">{row.label}</td>
                      <td className="px-4 py-1 text-right">
                        <input
                          aria-label={t('areaOf', { unit: row.label })}
                          type="number"
                          inputMode="decimal"
                          min="0.01"
                          step="0.01"
                          value={row.area}
                          onChange={(event) => setArea(row.unitId, event.target.value)}
                          className="w-28 rounded border border-slate-300 px-2 py-1 text-right tabular-nums"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm" loading={pending}>{t('save')}</Button>
              {saved !== null && <p role="status" className="text-sm text-green-700">{t('saved', { count: saved })}</p>}
            </div>
          </form>
        )}
      </div>
    </details>
  );
}
