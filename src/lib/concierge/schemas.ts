import { z } from 'zod';
import { isoDate, optionalId, optionalText } from '@/lib/schemas/payables';

export const SHIFTS = ['morning', 'afternoon', 'night'] as const;
export type Shift = (typeof SHIFTS)[number];

export const RegisterPackageSchema = z.object({
  unit_id: z.string().guid(),
  carrier: z.string().trim().min(1).max(80),
  description: optionalText(300),
});

export const PickupPackageSchema = z.object({
  id: z.string().guid(),
  picked_up_by: z.string().trim().min(1).max(120),
});

export const LogEntrySchema = z.object({
  shift: z.enum(SHIFTS),
  entry_date: isoDate,
  body: z.string().trim().min(1).max(2000),
  property_id: optionalId,
});

const optionalDate = isoDate.optional().catch(undefined);

export const LogFilterSchema = z.object({
  from: optionalDate,
  to: optionalDate,
  shift: z.enum(SHIFTS).optional().catch(undefined),
});
export type LogFilter = z.infer<typeof LogFilterSchema>;
