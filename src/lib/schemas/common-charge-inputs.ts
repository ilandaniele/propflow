import { z } from 'zod';
import { MONTH_PATTERN } from '@/lib/finance/month';

export const MAX_UNITS_PER_PROPERTY = 500;

const hasAtMostTwoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6;

export const MonthExpensesSchema = z.object({
  property_id: z.string().guid(),
  month: z.string().regex(MONTH_PATTERN),
});

export const PropertyUnitsSchema = z.object({
  property_id: z.string().guid(),
});

export const SaveUnitAreasSchema = z.object({
  property_id: z.string().guid(),
  units: z.array(z.object({
    unit_id: z.string().guid(),
    area_m2: z.number().positive().max(1_000_000).refine(hasAtMostTwoDecimals, 'At most two decimals').nullable(),
  })).min(1).max(MAX_UNITS_PER_PROPERTY)
    .refine((rows) => new Set(rows.map((row) => row.unit_id)).size === rows.length, 'Duplicate units'),
});

export type MonthExpensesInput = z.input<typeof MonthExpensesSchema>;
export type PropertyUnitsInput = z.input<typeof PropertyUnitsSchema>;
export type SaveUnitAreasInput = z.input<typeof SaveUnitAreasSchema>;
