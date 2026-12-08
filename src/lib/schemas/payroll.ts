import { z } from 'zod';
import { CURRENCIES } from '@/lib/finance/currency';
import { MONTH_PATTERN } from '@/lib/finance/month';
import { MAX_DOCUMENT_BYTES } from '@/lib/documents/types';
import { payrollTotalCents } from '@/lib/payroll/math';

const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const MIN_PERIOD_YEAR = 2000;
const MAX_PERIOD_YEAR = 2100;

const isRealDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDate, 'Invalid date');
const period = z.string().regex(MONTH_PATTERN).refine(
  (value) => Number(value.slice(0, 4)) >= MIN_PERIOD_YEAR && Number(value.slice(0, 4)) <= MAX_PERIOD_YEAR,
  `Year must be between ${MIN_PERIOD_YEAR} and ${MAX_PERIOD_YEAR}`,
);
const salary = z.coerce.number().positive().max(10_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals');
const adjustment = z.preprocess(
  blankToUndefined,
  z.coerce.number().min(0).max(10_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals').default(0),
);
const emptyFileToUndefined = (value: unknown) => (value instanceof File && value.size === 0 ? undefined : value);
const receipt = z.preprocess(
  emptyFileToUndefined,
  z.instanceof(File).refine((file) => file.size <= MAX_DOCUMENT_BYTES, 'File must be at most 5 MB').optional(),
);

const collaboratorFields = {
  full_name:       z.string().trim().min(1).max(120),
  position:        z.string().trim().min(1).max(80),
  document_number: z.preprocess(blankToUndefined, z.string().trim().max(30).optional()),
  start_date:      isoDate,
  base_salary:     salary,
  currency:        z.enum(CURRENCIES),
};

export const CreateCollaboratorSchema = z.object({ property_id: z.string().guid(), ...collaboratorFields });

export const UpdateCollaboratorSchema = z.object({ id: z.string().guid(), ...collaboratorFields });

export const CollaboratorActiveSchema = z.object({
  id:     z.string().guid(),
  active: z.enum(['true', 'false']).transform((value) => value === 'true'),
});

export const RecordPayrollSchema = z.object({
  collaborator_id: z.string().guid(),
  period,
  gross_amount:    salary,
  bonuses:         adjustment,
  deductions:      adjustment,
  paid_on:         z.preprocess(blankToUndefined, isoDate.optional()),
  receipt,
}).refine(
  (data) => payrollTotalCents({ gross: data.gross_amount, bonuses: data.bonuses, deductions: data.deductions }) > 0,
  { message: 'Deductions cannot exceed gross plus bonuses', path: ['deductions'] },
);

export const PayrollRecordIdSchema = z.object({ id: z.string().guid() });

export const PayrollPageSchema = z.object({
  month: z.string().regex(MONTH_PATTERN).optional().catch(undefined),
  page:  z.coerce.number().int().min(1).max(1000).catch(1),
});

export type RecordPayrollInput = z.infer<typeof RecordPayrollSchema>;
