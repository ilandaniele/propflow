import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { servicePayments } from '@/lib/db/schema';
import { optionalText, required } from '@/lib/data-import/schemas';
import { money, optionalMoney, yearMonth } from '../fields';
import { normalizeKey, selectInChunks } from '../lookup';
import type { EntityDefinition, RowDecision } from '../types';
import { findPropertiesByName } from './properties';

export const SERVICE_TYPES = ['agua', 'internet', 'gas', 'luz', 'otro'] as const;

export const ServicePaymentRowSchema = z.object({
  property_name: required(200),
  service_type:  z.preprocess((value) => (typeof value === 'string' ? normalizeKey(value) : value), z.enum(SERVICE_TYPES)),
  supply_number: optionalText(100),
  tope:          optionalMoney,
  month:         yearMonth,
  amount:        money,
});

export type ServicePaymentRow = z.infer<typeof ServicePaymentRowSchema>;

type MonthEntry = { amount: number | null; eecc: string | null; receipt_url: string | null };
type MonthlyData = Record<string, MonthEntry>;

export interface ExistingService {
  id: string;
  monthlyData: MonthlyData | null;
}

export interface ServiceRefs {
  propertyIds: Map<string, string>;
  existingServices: Map<string, ExistingService>;
}

interface ServiceGroup {
  id: string;
  isNew: boolean;
  months: Set<string>;
  values: Record<string, unknown> & { monthlyData: MonthlyData };
}

const serviceKey = (propertyId: string, serviceType: string, supplyNumber: string | null | undefined) =>
  `${propertyId}|${serviceType}|${normalizeKey(supplyNumber ?? '')}`;

async function loadServiceRefs(rows: ServicePaymentRow[], orgId: string): Promise<ServiceRefs> {
  const propertyIds = await findPropertiesByName(rows.map((row) => row.property_name), orgId);
  const existing = await selectInChunks([...propertyIds.values()], (part) =>
    db.select({
      id: servicePayments.id,
      propertyId: servicePayments.propertyId,
      serviceType: servicePayments.serviceType,
      supplyNumber: servicePayments.supplyNumber,
      monthlyData: servicePayments.monthlyData,
    }).from(servicePayments)
      .where(and(eq(servicePayments.orgId, orgId), inArray(servicePayments.propertyId, part))));
  return {
    propertyIds,
    existingServices: new Map(existing.map((service) => [
      serviceKey(service.propertyId ?? '', service.serviceType, service.supplyNumber),
      { id: service.id, monthlyData: service.monthlyData as MonthlyData | null },
    ])),
  };
}

/** Rows for the same service share one record: their months merge into its `monthly_data`. */
export function decideServicePayments(rows: ServicePaymentRow[], refs: ServiceRefs): RowDecision[] {
  const groups = new Map<string, ServiceGroup>();

  return rows.map((row) => {
    const propertyId = refs.propertyIds.get(normalizeKey(row.property_name));
    if (!propertyId) return { issues: [{ field: 'property_name', code: 'not_found' }] };

    const groupKey = serviceKey(propertyId, row.service_type, row.supply_number);
    let group = groups.get(groupKey);
    if (!group) {
      const existing = refs.existingServices.get(groupKey);
      group = {
        id: existing?.id ?? crypto.randomUUID(),
        isNew: !existing,
        months: new Set(),
        values: {
          propertyId,
          serviceType: row.service_type,
          supplyNumber: row.supply_number,
          monthlyData: { ...existing?.monthlyData },
        },
      };
      groups.set(groupKey, group);
    }

    if (!group.months.has(row.month)) {
      group.months.add(row.month);
      const previous = group.values.monthlyData[row.month];
      group.values.monthlyData[row.month] = {
        eecc: previous?.eecc ?? null,
        receipt_url: previous?.receipt_url ?? null,
        amount: Number(row.amount),
      };
      group.values.tope = row.tope ?? group.values.tope;
    }

    return {
      key: `${groupKey}|${row.month}`,
      id: group.id,
      action: group.isNew ? 'create' : 'update',
      values: group.values,
    };
  });
}

export const servicePaymentsImport: EntityDefinition<ServicePaymentRow> = {
  columns: ['property_name', 'service_type', 'supply_number', 'tope', 'month', 'amount'],
  requiredColumns: ['property_name', 'service_type', 'month', 'amount'],
  example: { property_name: 'Casa Miraflores', service_type: 'luz', supply_number: '1234567', tope: '300.00', month: '2026-03', amount: '245.50' },
  schema: ServicePaymentRowSchema,
  table: servicePayments,
  updateColumns: ['tope', 'monthlyData'],
  async plan(rows, orgId) {
    return decideServicePayments(rows, await loadServiceRefs(rows, orgId));
  },
};

