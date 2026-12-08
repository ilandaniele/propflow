import { describe, it, expect } from 'vitest';
import { ApprovePaymentsSchema } from '@/lib/schemas/payment';

const id = () => crypto.randomUUID();

describe('ApprovePaymentsSchema', () => {
  it('accepts a list of guids', () => {
    const ids = [id(), id()];
    expect(ApprovePaymentsSchema.parse({ payment_ids: ids }).payment_ids).toEqual(ids);
  });

  it('rejects an empty list', () => {
    expect(ApprovePaymentsSchema.safeParse({ payment_ids: [] }).success).toBe(false);
  });

  it('rejects more than 200 ids', () => {
    const ids = Array.from({ length: 201 }, id);
    expect(ApprovePaymentsSchema.safeParse({ payment_ids: ids }).success).toBe(false);
    expect(ApprovePaymentsSchema.safeParse({ payment_ids: ids.slice(0, 200) }).success).toBe(true);
  });

  it('rejects a malformed id', () => {
    expect(ApprovePaymentsSchema.safeParse({ payment_ids: [id(), 'nope'] }).success).toBe(false);
  });

  it('rejects a missing field', () => {
    expect(ApprovePaymentsSchema.safeParse({}).success).toBe(false);
  });

  it('reads repeated form fields through getAll', () => {
    const form = new FormData();
    const ids = [id(), id(), id()];
    for (const paymentId of ids) form.append('payment_ids', paymentId);
    expect(ApprovePaymentsSchema.parse({ payment_ids: form.getAll('payment_ids') }).payment_ids).toEqual(ids);
  });
});
