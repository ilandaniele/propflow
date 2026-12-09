import { z } from 'zod';
import { isCalendarDate } from '@/lib/finance/month';

const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);

export const TransferUnitSchema = z.object({
  unit_id: z.string().guid(),
  contract_id: z.preprocess(blankToUndefined, z.string().guid().optional()),
  delivery_date: z.string().refine(isCalendarDate),
  tenant_id: z.preprocess(blankToUndefined, z.string().guid().optional()),
  full_name: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  email: z.preprocess(blankToUndefined, z.string().trim().email().max(200).optional()),
  phone: z.preprocess(blankToUndefined, z.string().trim().max(40).optional()),
}).refine((data) => Boolean(data.tenant_id) !== Boolean(data.full_name), { path: ['tenant_id'] });

export type TransferUnitInput = z.infer<typeof TransferUnitSchema>;

export const SetDeveloperSchema = z.object({
  tenant_id: z.string().guid(),
  is_developer: z.enum(['true', 'false']).transform((value) => value === 'true'),
});
