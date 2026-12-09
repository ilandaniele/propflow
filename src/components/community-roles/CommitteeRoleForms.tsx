'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { grantCommittee, revokeCommittee } from '@/app/actions/community-roles';
import { Button } from '@/components/ui/Button';
import type { ActionResult } from '@/lib/errors';

export function GrantCommitteeForm({ tenantId, properties }: { tenantId: string; properties: { id: string; name: string }[] }) {
  const t = useTranslations('communityRoles.admin');
  const [state, action, pending] = useActionState<ActionResult, FormData>(grantCommittee, {});

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="tenant_id" value={tenantId} />
      <select
        name="property_id"
        required
        defaultValue=""
        aria-label={t('propertyLabel')}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
      >
        <option value="" disabled>{t('propertyPlaceholder')}</option>
        {properties.map((property) => (
          <option key={property.id} value={property.id}>{property.name}</option>
        ))}
      </select>
      <Button type="submit" size="sm" loading={pending}>{t('grant')}</Button>
      {state.error && <span className="text-xs text-red-600" role="alert">{state.error.code === 'NOT_RESIDENT' ? t('notResident') : t('error')}</span>}
    </form>
  );
}

export function RevokeCommitteeButton({ tenantId, propertyId }: { tenantId: string; propertyId: string }) {
  const t = useTranslations('communityRoles.admin');
  const [state, action, pending] = useActionState<ActionResult, FormData>(revokeCommittee, {});

  return (
    <form action={action} className="inline-flex items-center gap-2">
      <input type="hidden" name="tenant_id" value={tenantId} />
      <input type="hidden" name="property_id" value={propertyId} />
      <Button type="submit" size="sm" variant="ghost" loading={pending}>{t('revoke')}</Button>
      {state.error && <span className="text-xs text-red-600" role="alert">{t('error')}</span>}
    </form>
  );
}
