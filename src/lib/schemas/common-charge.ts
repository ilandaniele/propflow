import { z } from 'zod';
import { COMMON_SPLIT_METHODS } from '@/lib/finance/common-charge-split';
import { MONTH_PATTERN, isCalendarDate } from '@/lib/finance/month';

const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

export const CommonChargeSchema = z.object({
  property_id: z.string().guid(),
  description: z.string().trim().min(1).max(120),
  total_amount: z.coerce.number().min(0).max(10_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals'),
  method: z.enum(COMMON_SPLIT_METHODS),
  month: z.string().regex(MONTH_PATTERN),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isCalendarDate, 'Invalid date'),
  include_payroll: z.boolean().default(false),
  expected_payroll_cents: z.number().int().min(0).max(1_000_000_000_000).optional(),
});

export type CommonChargeInput = z.input<typeof CommonChargeSchema>;
