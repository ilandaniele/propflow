import { z } from 'zod';

export const RecordPaymentSchema = z.object({
  contract_id: z.string().guid(),
  amount: z.coerce.number().positive('Amount must be positive').max(9_999_999),
  paid_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD'),
  method: z.enum(['cash', 'transfer', 'card', 'other']).default('transfer'),
  reference: z.string().max(500).optional().or(z.literal('')),
  period_month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM').optional().or(z.literal('')),
});

export const ApprovePaymentSchema = z.object({
  payment_id: z.string().guid(),
});

export const ApprovePaymentsSchema = z.object({
  payment_ids: z.array(z.string().guid()).min(1).max(200),
});

export const CreateChargeSchema = z.object({
  contract_id: z.string().guid(),
  tenant_id: z.string().guid(),
  amount: z.coerce.number().positive().max(9_999_999),
  description: z.string().min(1).max(500),
  period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
});

export type RecordPaymentInput = z.infer<typeof RecordPaymentSchema>;
export type ApprovePaymentInput = z.infer<typeof ApprovePaymentSchema>;
export type ApprovePaymentsInput = z.infer<typeof ApprovePaymentsSchema>;
export type CreateChargeInput = z.infer<typeof CreateChargeSchema>;

export const PaymentReceiptSchema = z.object({
  payment_id: z.string().guid(),
});
