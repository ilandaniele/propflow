import { z } from 'zod';
import { LATE_FEE_MODES } from '@/lib/finance/late-fee';

const optionalNumber = (schema: z.ZodNumber) =>
  z.preprocess((value) => (value === '' || value === undefined || value === null ? undefined : value), z.coerce.number().pipe(schema).optional());

export const LateFeeSettingsSchema = z
  .object({
    enabled: z.enum(['true', 'false']).transform((v) => v === 'true'),
    mode: z.enum(LATE_FEE_MODES),
    monthly_rate_percent: optionalNumber(z.number().positive().max(20)),
    fixed_amount: optionalNumber(z.number().positive().max(100_000)),
    grace_days: z.coerce.number().int().min(0).max(90),
    cap_percent: optionalNumber(z.number().positive().max(100)),
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'rate' && data.monthly_rate_percent === undefined) {
      ctx.addIssue({ code: 'custom', path: ['monthly_rate_percent'], message: 'Required for rate mode' });
    }
    if (data.mode === 'fixed' && data.fixed_amount === undefined) {
      ctx.addIssue({ code: 'custom', path: ['fixed_amount'], message: 'Required for fixed mode' });
    }
  });

export type LateFeeSettingsInput = z.output<typeof LateFeeSettingsSchema>;

export const WaiveLateFeeSchema = z.object({
  charge_id: z.string().guid(),
  reason: z.string().trim().min(3).max(500),
});
