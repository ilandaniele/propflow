'use client';

import { useActionState, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { emitEinvoiceAction } from '@/app/actions/einvoices';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';
import type { ActionResult } from '@/lib/errors';
import type { CustomerDocType as PeruCustomerDocType, DocType } from '@/lib/einvoice/calc';
import type { TaxTreatment } from '@/lib/einvoice/chile';
import type { Country } from '@/lib/einvoice/providers';
import { useActionError } from './useActionError';

type CustomerDocType = PeruCustomerDocType | 'rut';

interface ChargeOption {
  id: string;
  label: string;
  customerName: string;
  customerDoc: string;
}

const TAX_ID: Record<Country, CustomerDocType> = { PE: 'ruc', CL: 'rut' };
const PERSONAL_ID: Record<Country, CustomerDocType> = { PE: 'dni', CL: 'rut' };
const DOC_PATTERN: Record<CustomerDocType, string | undefined> = {
  ruc: '\\d{11}',
  dni: '\\d{8}',
  rut: '[\\d.]{7,10}-?[\\dkK]',
  none: undefined,
};

function SubmitButton() {
  const t = useTranslations('einvoices');
  const { pending } = useFormStatus();
  return <Button type="submit" disabled={pending}>{pending ? t('emitting') : t('emit')}</Button>;
}

function defaultDocType(country: Country, docType: DocType, charge: ChargeOption): CustomerDocType {
  if (docType === 'factura') return TAX_ID[country];
  return charge.customerDoc ? PERSONAL_ID[country] : 'none';
}

export function EmitEinvoiceForm({ charges, country, taxTreatment }: { charges: ChargeOption[]; country: Country; taxTreatment: TaxTreatment }) {
  const t = useTranslations('einvoices');
  const [state, action] = useActionState<ActionResult | null, FormData>(emitEinvoiceAction, null);
  const [chargeId, setChargeId] = useState(charges[0].id);
  const charge = charges.find((option) => option.id === chargeId) ?? charges[0];
  const [docType, setDocType] = useState<DocType>('boleta');
  const [customerDocType, setCustomerDocType] = useState<CustomerDocType>(defaultDocType(country, 'boleta', charges[0]));
  const errorMessage = useActionError(state);
  const needsDetails = country === 'CL' && docType === 'factura';
  const exempt = country === 'CL' && taxTreatment === 'exento';

  function selectCharge(id: string) {
    const next = charges.find((option) => option.id === id) ?? charges[0];
    setChargeId(next.id);
    setCustomerDocType(defaultDocType(country, docType, next));
  }

  function selectDocType(next: DocType) {
    setDocType(next);
    setCustomerDocType(defaultDocType(country, next, charge));
  }

  return (
    <form action={action} key={charge.id} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <Select label={t('charge')} name="charge_id" required value={charge.id} onChange={(e) => selectCharge(e.target.value)} className="sm:col-span-2">
        {charges.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
      </Select>
      <Select label={t('docType')} name="doc_type" value={docType} onChange={(e) => selectDocType(e.target.value as DocType)}>
        <option value="boleta">{t(exempt ? 'boleta_exenta' : 'boleta')}</option>
        <option value="factura">{t(exempt ? 'factura_exenta' : 'factura')}</option>
      </Select>
      <Select label={t('customerDocType')} name="customer_doc_type" value={customerDocType} onChange={(e) => setCustomerDocType(e.target.value as CustomerDocType)}>
        {docType === 'factura' ? <option value={TAX_ID[country]}>{t(TAX_ID[country])}</option> : (
          <>
            <option value={PERSONAL_ID[country]}>{t(PERSONAL_ID[country])}</option>
            <option value="none">{t(country === 'CL' ? 'noDocumentCl' : 'noDocument')}</option>
          </>
        )}
      </Select>
      {customerDocType !== 'none' && (
        <Input
          label={t('customerDocNumber')}
          name="customer_doc_number"
          required
          inputMode={customerDocType === 'rut' ? 'text' : 'numeric'}
          pattern={DOC_PATTERN[customerDocType]}
          defaultValue={customerDocType === PERSONAL_ID[country] ? charge.customerDoc : ''}
        />
      )}
      <Input label={t('customerName')} name="customer_name" required maxLength={100} defaultValue={charge.customerName} />
      {needsDetails && (
        <>
          <Input label={t('customerGiro')} name="customer_giro" required maxLength={40} />
          <Input label={t('customerAddress')} name="customer_address" required maxLength={70} />
          <Input label={t('customerComuna')} name="customer_comuna" required maxLength={20} />
        </>
      )}
      <div className="sm:col-span-2">
        <SubmitButton />
      </div>
      {errorMessage && <p className="text-sm text-red-600 sm:col-span-2" role="alert">{errorMessage}</p>}
      {state && !state.error && <p className="text-sm text-green-700 sm:col-span-2" role="status">{t('emitted')}</p>}
    </form>
  );
}
