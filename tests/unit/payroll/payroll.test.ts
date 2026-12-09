import { describe, expect, it } from 'vitest';
import { payrollExpenseDescription, payrollIncurredOn, payrollTotalCents } from '@/lib/payroll/math';
import { CollaboratorActiveSchema, CreateCollaboratorSchema, PayrollPageSchema, RecordPayrollSchema } from '@/lib/schemas/payroll';

const ID = '11111111-1111-4111-8111-111111111111';

describe('payroll math', () => {
  it('adds bonuses and subtracts deductions in cents', () => {
    expect(payrollTotalCents({ gross: 1500.1, bonuses: 0.2, deductions: 150.15 })).toBe(135015);
  });

  it('builds the expense description and the first day of the period', () => {
    expect(payrollExpenseDescription('Ana Pérez', '2026-03')).toBe('Remuneración Ana Pérez · 2026-03');
    expect(payrollIncurredOn('2026-03')).toBe('2026-03-01');
  });
});

describe('payroll schemas', () => {
  const collaborator = { property_id: ID, full_name: ' Ana ', position: 'Conserje', document_number: '', start_date: '2026-01-15', base_salary: '1500', currency: 'PEN' };

  it('parses a collaborator and drops a blank document number', () => {
    const parsed = CreateCollaboratorSchema.parse(collaborator);
    expect(parsed).toMatchObject({ full_name: 'Ana', base_salary: 1500, currency: 'PEN' });
    expect(parsed.document_number).toBeUndefined();
  });

  it('rejects a zero salary, three decimals and an unknown currency', () => {
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, base_salary: '0' }).success).toBe(false);
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, base_salary: '10.001' }).success).toBe(false);
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, currency: 'ARS' }).success).toBe(false);
  });

  it('turns the active flag into a boolean', () => {
    expect(CollaboratorActiveSchema.parse({ id: ID, active: 'false' }).active).toBe(false);
  });

  const record = { collaborator_id: ID, period: '2026-03', gross_amount: '1500', bonuses: '', deductions: '', paid_on: '' };

  it('defaults blank adjustments to zero and ignores an empty receipt', () => {
    const parsed = RecordPayrollSchema.parse({ ...record, receipt: new File([], '') });
    expect(parsed).toMatchObject({ gross_amount: 1500, bonuses: 0, deductions: 0 });
    expect(parsed.paid_on).toBeUndefined();
    expect(parsed.receipt).toBeUndefined();
  });

  it('rejects deductions that leave nothing to pay and a bad period', () => {
    const tooMuch = RecordPayrollSchema.safeParse({ ...record, deductions: '1500' });
    expect(tooMuch.success).toBe(false);
    expect(tooMuch.error?.flatten().fieldErrors.deductions).toBeDefined();
    expect(RecordPayrollSchema.safeParse({ ...record, period: '2026-13' }).success).toBe(false);
  });

  it('rejects impossible calendar dates and periods outside 2000-2100', () => {
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, start_date: '2026-02-30' }).success).toBe(false);
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, start_date: '2026-13-01' }).success).toBe(false);
    expect(CreateCollaboratorSchema.safeParse({ ...collaborator, start_date: '2024-02-29' }).success).toBe(true);
    expect(RecordPayrollSchema.safeParse({ ...record, paid_on: '2026-04-31' }).success).toBe(false);
    expect(RecordPayrollSchema.safeParse({ ...record, period: '1999-12' }).success).toBe(false);
    expect(RecordPayrollSchema.safeParse({ ...record, period: '2101-01' }).success).toBe(false);
    expect(RecordPayrollSchema.safeParse({ ...record, period: '2100-12' }).success).toBe(true);
  });

  it('falls back to safe paging values', () => {
    expect(PayrollPageSchema.parse({ month: 'bad', page: '-3' })).toEqual({ month: undefined, page: 1 });
  });
});
