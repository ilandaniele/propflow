import { z } from 'zod';
import { COMMON_SPLIT_METHODS } from '@/lib/finance/common-charge-split';
import { MONTH_PATTERN } from '@/lib/finance/month';
import { FUND_KINDS, FUND_RULES } from '@/lib/funds/fund-math';

const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

const percent = z.coerce.number().positive().max(100).refine(hasAtMostTwoDecimals, 'At most two decimals');
const optionalPercent = z.preprocess((value) => (value === '' ? undefined : value), percent.optional());
const name = z.string().trim().min(1).max(120);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const CreateFundSchema = z.object({
  property_id: z.string().guid(),
  name,
  kind: z.enum(FUND_KINDS),
  rule: z.enum(FUND_RULES),
  percent: optionalPercent,
}).refine((data) => (data.rule === 'percent') === (data.percent !== undefined), {
  message: 'Percent is required for percent funds only',
  path: ['percent'],
});

export const UpdateFundSchema = z.object({
  id: z.string().guid(),
  name,
  kind: z.enum(FUND_KINDS),
  percent: optionalPercent,
});

export const FundIdSchema = z.object({ id: z.string().guid() });

export const BillContributionSchema = z.object({
  fund_id: z.string().guid(),
  month: z.string().regex(MONTH_PATTERN),
  due_date: isoDate,
});

export const LevyFeeSchema = z.object({
  fund_id: z.string().guid(),
  description: z.string().trim().min(1).max(120),
  total_amount: z.coerce.number().positive().max(10_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals'),
  installments: z.coerce.number().int().min(1).max(60),
  start_month: z.string().regex(MONTH_PATTERN),
  due_day: z.coerce.number().int().min(1).max(28),
  method: z.enum(COMMON_SPLIT_METHODS),
});

export const FundListSchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).catch(1),
});

export type LevyFeeInput = z.infer<typeof LevyFeeSchema>;
export type BillContributionInput = z.infer<typeof BillContributionSchema>;
