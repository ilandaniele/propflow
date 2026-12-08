'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { ACCOUNT_TYPES, POSTING_ROLES } from '@/lib/accounting/constants';
import type { AccountDto } from '@/lib/accounting/accounts';
import { CHART_TEMPLATES } from '@/lib/accounting/templates';
import { useAccountingRequest } from './useAccountingRequest';

const ACCOUNTS_API = '/api/admin/accounting/accounts';

function ErrorText({ error }: { error: string | null }) {
  return error ? <p className="text-sm text-red-600" role="alert">{error}</p> : null;
}

export function AccountCreateForm() {
  const t = useTranslations('accounting.accounts');
  const { send, error, pending } = useAccountingRequest();

  function submit(formData: FormData) {
    const role = String(formData.get('postingRole') ?? '');
    send(ACCOUNTS_API, 'POST', {
      code: formData.get('code'),
      name: formData.get('name'),
      type: formData.get('type'),
      postingRole: role || null,
    });
  }

  return (
    <form action={submit} className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-[8rem_1fr_10rem_12rem_auto] sm:items-end">
        <Input label={t('code')} name="code" required maxLength={20} pattern="[0-9A-Za-z.\-]{1,20}" />
        <Input label={t('name')} name="name" required maxLength={120} />
        <Select label={t('type')} name="type" required defaultValue="asset">
          {ACCOUNT_TYPES.map((type) => <option key={type} value={type}>{t(`types.${type}`)}</option>)}
        </Select>
        <Select label={t('role')} name="postingRole" defaultValue="">
          <option value="">{t('none')}</option>
          {POSTING_ROLES.map((role) => <option key={role} value={role}>{t(`roles.${role}`)}</option>)}
        </Select>
        <Button type="submit" size="sm" loading={pending}>{t('add')}</Button>
      </div>
      <ErrorText error={error} />
    </form>
  );
}

export function SeedTemplateForm() {
  const t = useTranslations('accounting.accounts');
  const { send, error, pending } = useAccountingRequest();
  return (
    <form action={(formData) => send(`${ACCOUNTS_API}/seed`, 'POST', { template: formData.get('template') })} className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <Select label={t('seedTitle')} name="template" defaultValue={CHART_TEMPLATES[0]}>
          {CHART_TEMPLATES.map((template) => <option key={template} value={template}>{t(`templates.${template}`)}</option>)}
        </Select>
        <Button type="submit" size="sm" variant="secondary" loading={pending}>{t('seedButton')}</Button>
      </div>
      <p className="text-xs text-slate-500">{t('seedHint')}</p>
      <ErrorText error={error} />
    </form>
  );
}

export function AccountRowActions({ account }: { account: AccountDto }) {
  const t = useTranslations('accounting.accounts');
  const { send, error, pending } = useAccountingRequest();
  const url = `${ACCOUNTS_API}/${account.id}`;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => send(url, 'PATCH', { active: !account.active })}>
          {account.active ? t('deactivate') : t('activate')}
        </Button>
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => send(url, 'DELETE')}>{t('delete')}</Button>
      </div>
      <ErrorText error={error} />
    </div>
  );
}
