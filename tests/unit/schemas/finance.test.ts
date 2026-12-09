import { describe, it, expect } from 'vitest';
import { CommonChargeSchema } from '@/lib/schemas/common-charge';
import { CreateExpenseSchema, UpdateExpenseSchema } from '@/lib/schemas/finance';

describe('expense amounts', () => {
  const expense = { description: 'Luz', incurred_on: '2026-03-15' };

  it('accepts up to two decimals', () => {
    expect(CreateExpenseSchema.safeParse({ ...expense, amount: '120.50' }).success).toBe(true);
    expect(UpdateExpenseSchema.safeParse({ id: '00000000-0000-0000-0000-000000000001', amount: '10' }).success).toBe(true);
  });

  it('rejects sub-cent amounts on create and update', () => {
    expect(CreateExpenseSchema.safeParse({ ...expense, amount: '10.005' }).success).toBe(false);
    expect(UpdateExpenseSchema.safeParse({ id: '00000000-0000-0000-0000-000000000001', amount: '0.001' }).success).toBe(false);
  });
});

describe('common charge due date', () => {
  const charge = { property_id: '00000000-0000-0000-0000-000000000002', description: 'Ascensor', total_amount: '100', method: 'equal', month: '2026-02', due_date: '2026-03-10' };

  it('requires a real calendar date', () => {
    expect(CommonChargeSchema.safeParse(charge).success).toBe(true);
    for (const due_date of ['2026-02-31', '2026-13-01', '2026-00-10']) expect(CommonChargeSchema.safeParse({ ...charge, due_date }).success).toBe(false);
  });
});
