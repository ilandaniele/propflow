import { sqliteTable, text, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { id, ts, money, dateStr, bool } from './columns';
import { organizations, profiles, properties } from './core';
import { expenses } from './finance';
import { documents } from './ops';

export const payrollCollaborators = sqliteTable('payroll_collaborators', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  propertyId:     text('property_id').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  fullName:       text('full_name').notNull(),
  position:       text('position').notNull(),
  documentNumber: text('document_number'),
  startDate:      dateStr('start_date').notNull(),
  baseSalary:     money('base_salary').notNull(),
  currency:       text('currency').notNull().default('PEN'),
  active:         bool('active').notNull().default(true),
  createdAt:      ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:      ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  index('idx_payroll_collaborators_org_property').on(t.orgId, t.propertyId),
  check('payroll_collaborators_salary_check', sql`CAST(base_salary AS REAL) > 0`),
  check('payroll_collaborators_currency_check', sql`currency IN ('PEN','USD','EUR')`),
]);

export const payrollRecords = sqliteTable('payroll_records', {
  id:             id(),
  orgId:          text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  collaboratorId: text('collaborator_id').notNull().references(() => payrollCollaborators.id, { onDelete: 'cascade' }),
  period:         text('period').notNull(),
  grossAmount:    money('gross_amount').notNull(),
  bonuses:        money('bonuses').notNull().default('0.00'),
  deductions:     money('deductions').notNull().default('0.00'),
  totalAmount:    money('total_amount').notNull(),
  currency:       text('currency').notNull().default('PEN'),
  paidOn:         dateStr('paid_on'),
  documentId:     text('document_id').references(() => documents.id, { onDelete: 'set null' }),
  expenseId:      text('expense_id').references(() => expenses.id, { onDelete: 'set null' }),
  createdBy:      text('created_by').references(() => profiles.id, { onDelete: 'set null' }),
  createdAt:      ts('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt:      ts('updated_at').notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex('uq_payroll_records_collaborator_period').on(t.collaboratorId, t.period),
  index('idx_payroll_records_org_period').on(t.orgId, t.period),
  check('payroll_records_gross_check', sql`CAST(gross_amount AS REAL) > 0`),
  check('payroll_records_bonuses_check', sql`CAST(bonuses AS REAL) >= 0`),
  check('payroll_records_deductions_check', sql`CAST(deductions AS REAL) >= 0`),
  check('payroll_records_total_check', sql`CAST(total_amount AS REAL) > 0`),
  check('payroll_records_currency_check', sql`currency IN ('PEN','USD','EUR')`),
]);
