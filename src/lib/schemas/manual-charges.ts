import { z } from 'zod';
import { MONTH_PATTERN } from '@/lib/finance/month';
import { SERVICE_TYPES } from '@/lib/finance/service-payment-entry';
import { isoDate, money, optionalId, optionalText } from './payables';

const month = z.string().regex(MONTH_PATTERN);

export const CreateAdditionalChargeSchema = z.object({
  contract_id: z.string().guid(),
  concept_id: optionalId,
  description: optionalText(500),
  amount: money,
  period: month,
  due_date: isoDate,
}).refine(
  (data) => Boolean(data.concept_id || data.description),
  { message: 'Pick a concept or write a description', path: ['description'] },
);
export type CreateAdditionalChargeInput = z.infer<typeof CreateAdditionalChargeSchema>;

export const CreateServicePaymentSchema = z.object({
  property_id: z.string().guid(),
  service_type: z.enum(SERVICE_TYPES),
  supply_number: optionalText(50),
  period: month,
  amount: money,
  paid_on: isoDate,
  tope: z.union([z.literal(''), money]).optional().transform((value) => (value === '' ? undefined : value)),
});
export type CreateServicePaymentInput = z.infer<typeof CreateServicePaymentSchema>;
