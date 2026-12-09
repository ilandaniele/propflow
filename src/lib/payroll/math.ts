import { toCents } from '@/lib/finance/common-charge-split';

export const PAYROLL_CATEGORY_NAME = 'Remuneraciones';

export interface PayrollAmounts {
  gross:      number;
  bonuses:    number;
  deductions: number;
}

export const payrollTotalCents = ({ gross, bonuses, deductions }: PayrollAmounts) =>
  toCents(gross) + toCents(bonuses) - toCents(deductions);

export const payrollExpenseDescription = (fullName: string, period: string) => `Remuneración ${fullName} · ${period}`;

export const payrollIncurredOn = (period: string) => `${period}-01`;
