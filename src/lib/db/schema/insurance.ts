import { sqliteTable, text, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { createdAt, dateStr, id, money, ts, updatedAt } from './columns';
import { organizations, properties } from './core';
import { documents } from './ops';

export const buildingInsurancePolicies = sqliteTable('building_insurance_policies', {
  id:                  id(),
  orgId:               text('org_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  propertyId:          text('property_id').notNull().references(() => properties.id, { onDelete: 'cascade' }),
  insurer:             text('insurer').notNull(),
  coverageType:        text('coverage_type').notNull(),
  coverageDescription: text('coverage_description'),
  policyNumber:        text('policy_number').notNull(),
  startDate:           dateStr('start_date').notNull(),
  endDate:             dateStr('end_date').notNull(),
  premiumAmount:       money('premium_amount').notNull(),
  currency:            text('currency').notNull().default('PEN'),
  documentId:          text('document_id').references(() => documents.id, { onDelete: 'set null' }),
  expiryNotifiedFor:   dateStr('expiry_notified_for'),
  archivedAt:          ts('archived_at'),
  createdAt:           createdAt(),
  updatedAt:           updatedAt(),
}, (t) => [
  index('idx_building_insurance_org_end').on(t.orgId, t.archivedAt, t.endDate),
  index('idx_building_insurance_property').on(t.propertyId),
  check('building_insurance_coverage_type_check', sql`coverage_type IN ('fire','earthquake','all_risk','liability','other')`),
  check('building_insurance_dates_check', sql`end_date >= start_date`),
]);
