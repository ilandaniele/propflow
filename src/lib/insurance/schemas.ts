import { z } from 'zod';
import { INSURANCE_COVERAGE_TYPES } from '@/lib/insurance/constants';
import { CURRENCIES } from '@/lib/finance/currency';
import { MAX_DOCUMENT_BYTES } from '@/lib/documents/types';

const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const noFileToUndefined = (value: unknown) => (value instanceof File && value.size === 0 ? undefined : value);

const policyFields = z.object({
  property_id:          z.string().guid(),
  insurer:              z.string().trim().min(1).max(120),
  coverage_type:        z.enum(INSURANCE_COVERAGE_TYPES),
  coverage_description: z.preprocess(emptyToUndefined, z.string().trim().max(1000).optional()),
  policy_number:        z.string().trim().min(1).max(80),
  start_date:           z.iso.date(),
  end_date:             z.iso.date(),
  premium_amount:       z.coerce.number().positive().max(100_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals'),
  currency:             z.enum(CURRENCIES),
  document:             z.preprocess(
    noFileToUndefined,
    z.instanceof(File).refine((file) => file.size <= MAX_DOCUMENT_BYTES, 'File must be at most 5 MB').optional(),
  ),
});

const endNotBeforeStart = (data: { start_date: string; end_date: string }) => data.end_date >= data.start_date;
const DATES_ERROR = { message: 'End date must be on or after start date', path: ['end_date'] };

export const CreatePolicySchema = policyFields.refine(endNotBeforeStart, DATES_ERROR);

export const UpdatePolicySchema = policyFields.extend({ id: z.string().guid() }).refine(endNotBeforeStart, DATES_ERROR);

export const ArchivePolicySchema = z.object({
  id:       z.string().guid(),
  archived: z.enum(['true', 'false']).transform((value) => value === 'true'),
});

export type PolicyInput = z.infer<typeof CreatePolicySchema>;
