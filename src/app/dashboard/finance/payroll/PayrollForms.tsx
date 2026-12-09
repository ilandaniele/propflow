'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import {
  createCollaborator,
  deletePayrollRecord,
  getPayrollReceiptUrl,
  recordPayroll,
  setCollaboratorActive,
  updateCollaborator,
} from '@/app/actions/payroll';
import { ActionForm } from '@/components/utility-contracts/ActionForm';
import { Input, Select } from '@/components/ui/Input';
import { CURRENCIES } from '@/lib/finance/currency';

type Option = { id: string; name: string };
const formClass = 'grid gap-3 sm:grid-cols-2 items-end';

export interface CollaboratorFormValues {
  id: string;
  fullName: string;
  position: string;
  documentNumber: string | null;
  startDate: string;
  baseSalary: string;
  currency: string;
}

export interface PayrollRecordValues {
  grossAmount: string;
  bonuses: string;
  deductions: string;
  paidOn: string | null;
}

function CollaboratorFields({ prefix, collaborator }: { prefix: string; collaborator?: CollaboratorFormValues }) {
  const t = useTranslations('payroll');
  return (
    <>
      <Input id={`${prefix}-name`} label={t('form.fullName')} name="full_name" defaultValue={collaborator?.fullName} required maxLength={120} />
      <Input id={`${prefix}-position`} label={t('form.position')} name="position" defaultValue={collaborator?.position} required maxLength={80} />
      <Input id={`${prefix}-document`} label={t('form.documentNumber')} name="document_number" defaultValue={collaborator?.documentNumber ?? ''} maxLength={30} />
      <Input id={`${prefix}-start`} label={t('form.startDate')} name="start_date" type="date" defaultValue={collaborator?.startDate} required />
      <Input id={`${prefix}-salary`} label={t('form.baseSalary')} name="base_salary" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={collaborator?.baseSalary} required />
      <Select id={`${prefix}-currency`} label={t('form.currency')} name="currency" defaultValue={collaborator?.currency ?? 'PEN'}>
        {CURRENCIES.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
      </Select>
    </>
  );
}

export function CreateCollaboratorForm({ properties }: { properties: Option[] }) {
  const t = useTranslations('payroll');
  return (
    <ActionForm action={createCollaborator} submitLabel={t('form.create')} pendingLabel={t('form.saving')} className={formClass}>
      <Select id="collaborator-property" label={t('form.property')} name="property_id" required defaultValue="">
        <option value="" disabled>{t('form.chooseProperty')}</option>
        {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
      </Select>
      <CollaboratorFields prefix="collaborator-new" />
    </ActionForm>
  );
}

export function EditCollaboratorForm({ collaborator }: { collaborator: CollaboratorFormValues }) {
  const t = useTranslations('payroll');
  return (
    <ActionForm action={updateCollaborator} submitLabel={t('form.save')} pendingLabel={t('form.saving')} className={formClass}>
      <input type="hidden" name="id" value={collaborator.id} />
      <CollaboratorFields prefix={`collaborator-${collaborator.id}`} collaborator={collaborator} />
    </ActionForm>
  );
}

export function ToggleActiveForm({ collaboratorId, active }: { collaboratorId: string; active: boolean }) {
  const t = useTranslations('payroll');
  return (
    <ActionForm action={setCollaboratorActive} submitLabel={t(active ? 'actions.deactivate' : 'actions.activate')} pendingLabel="…" danger={active}>
      <input type="hidden" name="id" value={collaboratorId} />
      <input type="hidden" name="active" value={String(!active)} />
    </ActionForm>
  );
}

export function RecordPayrollForm({ collaboratorId, month, baseSalary, record }: {
  collaboratorId: string;
  month: string;
  baseSalary: string;
  record: PayrollRecordValues | null;
}) {
  const t = useTranslations('payroll');
  const prefix = `payroll-${collaboratorId}`;
  return (
    <ActionForm action={recordPayroll} submitLabel={t('form.record')} pendingLabel={t('form.saving')} className={formClass}>
      <input type="hidden" name="collaborator_id" value={collaboratorId} />
      <Input id={`${prefix}-period`} label={t('form.period')} name="period" type="month" defaultValue={month} required />
      <Input id={`${prefix}-gross`} label={t('form.grossAmount')} name="gross_amount" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={record?.grossAmount ?? baseSalary} required />
      <Input id={`${prefix}-bonuses`} label={t('form.bonuses')} name="bonuses" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={record?.bonuses ?? ''} />
      <Input id={`${prefix}-deductions`} label={t('form.deductions')} name="deductions" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={record?.deductions ?? ''} />
      <Input id={`${prefix}-paid`} label={t('form.paidOn')} name="paid_on" type="date" defaultValue={record?.paidOn ?? ''} />
      <Input id={`${prefix}-receipt`} label={t('form.receipt')} name="receipt" type="file" accept="application/pdf,image/jpeg,image/png" />
      <p className="sm:col-span-2 text-xs text-slate-500">{t('form.postingHint')}</p>
    </ActionForm>
  );
}

export function DeleteRecordForm({ recordId }: { recordId: string }) {
  const t = useTranslations('payroll');
  return (
    <ActionForm action={deletePayrollRecord} submitLabel={t('actions.deleteRecord')} pendingLabel="…" danger>
      <input type="hidden" name="id" value={recordId} />
    </ActionForm>
  );
}

export function ReceiptLink({ recordId }: { recordId: string }) {
  const t = useTranslations('payroll');
  const [failed, setFailed] = useState(false);
  const [pending, startOpening] = useTransition();

  const open = () => {
    setFailed(false);
    startOpening(async () => {
      const formData = new FormData();
      formData.set('id', recordId);
      const result = await getPayrollReceiptUrl({}, formData);
      if (result.data) window.location.assign(result.data.url);
      else setFailed(true);
    });
  };

  return (
    <button type="button" onClick={open} disabled={pending} className="text-xs text-brand-600 hover:underline disabled:opacity-50">
      {failed ? t('actions.receiptError') : t('actions.receipt')}
    </button>
  );
}
