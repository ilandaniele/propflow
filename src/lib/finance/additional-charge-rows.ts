import { monthBounds } from './month';

export interface AdditionalChargeRowsInput {
  orgId: string;
  contractId: string;
  tenantId: string;
  conceptId: string | null;
  description: string;
  amount: number;
  period: string;
  dueDate: string;
}

/**
 * An additional charge is stored twice: in `additional_charges` (the
 * "Cargos adicionales" register) and in `charges`, which is what the
 * account statement, payments and the tenant portal read.
 */
export function buildAdditionalChargeRows(input: AdditionalChargeRowsInput) {
  const [anio, mes] = input.period.split('-');
  const amount = input.amount.toFixed(2);
  return {
    additionalCharge: {
      orgId: input.orgId,
      contractId: input.contractId,
      conceptId: input.conceptId,
      mes,
      anio: Number(anio),
      amount,
      description: input.description,
    },
    charge: {
      orgId: input.orgId,
      contractId: input.contractId,
      tenantId: input.tenantId,
      period: monthBounds(input.period).start,
      description: input.description,
      amount,
      dueDate: input.dueDate,
      kind: null,
    },
  };
}
