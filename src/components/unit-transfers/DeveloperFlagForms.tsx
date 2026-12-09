'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { setTenantDeveloper } from '@/app/actions/unit-transfers';
import { Button } from '@/components/ui/Button';
import type { ActionResult } from '@/lib/errors';

export function MarkDeveloperForm({ tenants }: { tenants: { id: string; fullName: string }[] }) {
  const t = useTranslations('unitTransfers.deliveries');
  const [state, action, pending] = useActionState<ActionResult, FormData>(setTenantDeveloper, {});

  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="is_developer" value="true" />
      <select
        name="tenant_id"
        required
        defaultValue=""
        aria-label={t('markLabel')}
        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm"
      >
        <option value="" disabled>{t('markPlaceholder')}</option>
        {tenants.map((tenant) => (
          <option key={tenant.id} value={tenant.id}>{tenant.fullName}</option>
        ))}
      </select>
      <Button type="submit" size="sm" loading={pending}>{t('mark')}</Button>
      {state.error && <span className="text-xs text-red-600" role="alert">{t('error')}</span>}
    </form>
  );
}

export function UnmarkDeveloperButton({ tenantId }: { tenantId: string }) {
  const t = useTranslations('unitTransfers.deliveries');
  const [state, action, pending] = useActionState<ActionResult, FormData>(setTenantDeveloper, {});

  return (
    <form action={action} className="inline-flex items-center gap-2">
      <input type="hidden" name="tenant_id" value={tenantId} />
      <input type="hidden" name="is_developer" value="false" />
      <Button type="submit" size="sm" variant="ghost" loading={pending}>{t('unmark')}</Button>
      {state.error && <span className="text-xs text-red-600" role="alert">{t('error')}</span>}
    </form>
  );
}
