import { z } from 'zod';
import { currentMonth } from '@/lib/finance/month';

const optionalId = z
  .string()
  .max(64)
  .optional()
  .transform((value) => value || undefined);

export const ChargeBreakdownQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).default(() => Number(currentMonth(new Date()).slice(0, 4))),
  property_id: optionalId,
  unit_id: optionalId,
});

export type ChargeBreakdownQuery = z.infer<typeof ChargeBreakdownQuerySchema>;
