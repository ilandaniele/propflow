'use client';

import { useActionState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { createMaintenanceRequest } from '@/app/actions/maintenance';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';

type LocationGroup = { propertyId: string; propertyName: string; units: { id: string; label: string }[] };

type Props = {
  locations: LocationGroup[];
  assignees: { id: string; fullName: string | null }[];
  categories: readonly string[];
  priorities: readonly string[];
};

export function MaintenanceRequestForm({ locations, assignees, categories, priorities }: Props) {
  const t = useTranslations('maintenance.form');
  const tRoot = useTranslations();
  const router = useRouter();
  const [state, formAction, pending] = useActionState<ActionResult<{ id: string }> | null, FormData>(createMaintenanceRequest, null);

  useEffect(() => {
    if (state?.data) router.push('/dashboard/maintenance');
  }, [state, router]);

  return (
    <form action={formAction} className="space-y-4">
      <Input id="maintenance-title" name="title" label={t('title')} required maxLength={200} />
      <Textarea id="maintenance-description" name="description" label={t('description')} required rows={4} />
      <Select id="maintenance-location" name="location" label={t('location')} required defaultValue="">
        <option value="" disabled>{t('locationPlaceholder')}</option>
        {locations.map((group) => (
          <optgroup key={group.propertyId} label={group.propertyName}>
            <option value={`property:${group.propertyId}`}>{t('commonAreas')}</option>
            {group.units.map((unit) => <option key={unit.id} value={`unit:${unit.id}`}>{unit.label}</option>)}
          </optgroup>
        ))}
      </Select>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select id="maintenance-category" name="category" label={t('category')} required defaultValue="other">
          {categories.map((category) => <option key={category} value={category}>{tRoot(`incidents.categories.${category}`)}</option>)}
        </Select>
        <Select id="maintenance-priority" name="priority" label={t('priority')} defaultValue="medium">
          {priorities.map((priority) => <option key={priority} value={priority}>{tRoot(`incidents.priorities.${priority}`)}</option>)}
        </Select>
      </div>
      <Select id="maintenance-assignee" name="assigned_to" label={t('assignee')} defaultValue="">
        <option value="">{t('unassigned')}</option>
        {assignees.map((person) => <option key={person.id} value={person.id}>{person.fullName ?? person.id}</option>)}
      </Select>
      <Input id="maintenance-photo" name="photo" type="file" label={t('photo')} hint={t('photoHint')} accept="image/png,image/jpeg,image/webp" />
      {state?.error && <p role="alert" className="text-sm text-red-600">{actionErrorMessage(state.error)}</p>}
      <div className="flex justify-end">
        <Button type="submit" loading={pending}>{t('submit')}</Button>
      </div>
    </form>
  );
}
