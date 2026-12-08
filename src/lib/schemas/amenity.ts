import { z } from 'zod';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const blankToUndefined = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? undefined : value);
const optionalCount = z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(500).optional());
const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;
const price = z.preprocess(blankToUndefined, z.coerce.number().min(0).max(100_000).refine(hasAtMostTwoDecimals).default(0));

const bookingRules = {
  fee: price,
  deposit: price,
  cancel_hours: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(720).default(24)),
  monthly_limit: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(31).optional()),
};

export const AmenitySchema = z.object({
  property_id: z.string().guid(),
  name: z.string().trim().min(1).max(80),
  open_time: time,
  close_time: time,
  slot_minutes: z.coerce.number().int().min(15).max(720),
  capacity: optionalCount,
  ...bookingRules,
}).refine((value) => value.open_time < value.close_time, { path: ['close_time'], message: 'close_time must be after open_time' });

export const AmenityRulesSchema = z.object({ id: z.string().guid(), ...bookingRules });

export const BookAmenitySchema = z.object({
  amenity_id: z.string().guid(),
  booked_on: date,
  start_time: time,
  tenant_id: z.string().guid().optional().or(z.literal('').transform(() => undefined)),
  guest_count: optionalCount,
  comment: z.preprocess(blankToUndefined, z.string().trim().max(500).optional()),
});

export const CancelAmenityBookingSchema = z.object({ id: z.string().guid() });

export type AmenityInput = z.infer<typeof AmenitySchema>;
export type AmenityRulesInput = z.infer<typeof AmenityRulesSchema>;
export type BookAmenityInput = z.infer<typeof BookAmenitySchema>;
