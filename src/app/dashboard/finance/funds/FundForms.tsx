'use client';

import { useActionState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { billFundContribution, createFund, deleteFund, levyFundFee, updateFund, type FundBillingResult } from '@/app/actions/funds';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { COMMON_SPLIT_METHODS } from '@/lib/finance/common-charge-split';
import { FUND_KINDS, FUND_RULES, type FundKind, type FundRule } from '@/lib/funds/fund-math';

type Option = { id: string; name: string };
type FormAction<T> = (prev: ActionResult<T>, formData: FormData) => Promise<ActionResult<T>>;

function SubmitButton({ label, variant }: { label: string; variant?: 'danger' }) {
  const t = useTranslations('funds');
  const { pending } = useFormStatus();
  return <Button type="submit" variant={variant} disabled={pending}>{pending ? t('form.saving') : label}</Button>;
}

function ActionForm<T>({ action, submitLabel, success, className, variant, children }: {
  action: FormAction<T>;
  submitLabel: string;
  success: (data: T) => string;
  className?: string;
  variant?: 'danger';
  children: ReactNode;
}) {
  const [state, formAction] = useActionState<ActionResult<T>, FormData>(action, {});
  return (
    <form action={formAction} className={className ?? 'grid gap-3 sm:grid-cols-2'}>
      {children}
      <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
        <SubmitButton label={submitLabel} variant={variant} />
        {state.error && <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p>}
        {'data' in state && <p className="text-sm text-green-700" role="status">{success(state.data as T)}</p>}
      </div>
    </form>
  );
}

function KindSelect({ id, defaultValue }: { id: string; defaultValue?: FundKind }) {
  const t = useTranslations('funds');
  return (
    <Select id={id} label={t('form.kind')} name="kind" defaultValue={defaultValue ?? 'reserve'}>
      {FUND_KINDS.map((kind) => <option key={kind} value={kind}>{t(`kind.${kind}`)}</option>)}
    </Select>
  );
}

export function CreateFundForm({ properties }: { properties: Option[] }) {
  const t = useTranslations('funds');
  return (
    <ActionForm action={createFund} submitLabel={t('form.create')} success={() => t('form.created')}>
      <Select id="fund-property" label={t('form.property')} name="property_id" required defaultValue="">
        <option value="" disabled>{t('form.chooseProperty')}</option>
        {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
      </Select>
      <Input id="fund-name" label={t('form.name')} name="name" required maxLength={120} />
      <KindSelect id="fund-kind" />
      <Select id="fund-rule" label={t('form.rule')} name="rule" defaultValue="percent">
        {FUND_RULES.map((rule) => <option key={rule} value={rule}>{t(`rule.${rule}`)}</option>)}
      </Select>
      <Input id="fund-percent" label={t('form.percentHint')} name="percent" type="number" step="0.01" min="0.01" max="100" />
    </ActionForm>
  );
}

export function EditFundForm({ fund }: { fund: { id: string; name: string; kind: FundKind; rule: FundRule; percent: number | null } }) {
  const t = useTranslations('funds');
  return (
    <ActionForm action={updateFund} submitLabel={t('form.save')} success={() => t('form.saved')}>
      <input type="hidden" name="id" value={fund.id} />
      <Input id={`fund-name-${fund.id}`} label={t('form.name')} name="name" defaultValue={fund.name} required maxLength={120} />
      <KindSelect id={`fund-kind-${fund.id}`} defaultValue={fund.kind} />
      {fund.rule === 'percent' && (
        <Input id={`fund-percent-${fund.id}`} label={t('form.percent')} name="percent" type="number" step="0.01" min="0.01" max="100" defaultValue={fund.percent ?? undefined} required />
      )}
    </ActionForm>
  );
}

export function DeleteFundForm({ fundId }: { fundId: string }) {
  const t = useTranslations('funds');
  return (
    <ActionForm action={deleteFund} submitLabel={t('form.delete')} success={() => t('form.deleted')} variant="danger">
      <input type="hidden" name="id" value={fundId} />
      <p className="sm:col-span-2 text-sm text-slate-600">{t('form.deleteHint')}</p>
    </ActionForm>
  );
}

const billingSuccess = (t: ReturnType<typeof useTranslations>) =>
  (data: NonNullable<FundBillingResult['data']>) => t('form.billed', { created: data.created, billed: data.billedAmount, unbilled: data.unbilledAmount });

export function ContributionForm({ fundId, month, today }: { fundId: string; month: string; today: string }) {
  const t = useTranslations('funds');
  return (
    <ActionForm action={billFundContribution} submitLabel={t('form.bill')} success={billingSuccess(t)}>
      <input type="hidden" name="fund_id" value={fundId} />
      <Input id={`contribution-month-${fundId}`} label={t('form.month')} name="month" type="month" defaultValue={month} required />
      <Input id={`contribution-due-${fundId}`} label={t('form.dueDate')} name="due_date" type="date" defaultValue={today} required />
      <p className="sm:col-span-2 text-sm text-slate-600">{t('form.contributionHint')}</p>
    </ActionForm>
  );
}

export function FeeForm({ fundId, month }: { fundId: string; month: string }) {
  const t = useTranslations('funds');
  return (
    <ActionForm action={levyFundFee} submitLabel={t('form.levy')} success={billingSuccess(t)}>
      <input type="hidden" name="fund_id" value={fundId} />
      <Input id={`fee-description-${fundId}`} label={t('form.description')} name="description" required maxLength={120} />
      <Input id={`fee-total-${fundId}`} label={t('form.total')} name="total_amount" type="number" step="0.01" min="0.01" required />
      <Input id={`fee-installments-${fundId}`} label={t('form.installments')} name="installments" type="number" min="1" max="60" defaultValue={1} required />
      <Input id={`fee-start-${fundId}`} label={t('form.startMonth')} name="start_month" type="month" defaultValue={month} required />
      <Input id={`fee-due-day-${fundId}`} label={t('form.dueDay')} name="due_day" type="number" min="1" max="28" defaultValue={5} required />
      <Select id={`fee-method-${fundId}`} label={t('form.method')} name="method" defaultValue="equal">
        {COMMON_SPLIT_METHODS.map((method) => <option key={method} value={method}>{t(`method.${method}`)}</option>)}
      </Select>
    </ActionForm>
  );
}
