import { z } from 'zod';
import { optional } from '@/lib/data-import/schemas';

const MONEY = /^\d{1,8}(\.\d{1,2})?$/;

export const money = z.string().trim().regex(MONEY).transform((value) => Number(value).toFixed(2));
export const positiveMoney = money.refine((value) => Number(value) > 0);
export const optionalMoney = optional(money);
export const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/);
export const yearMonth = z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
