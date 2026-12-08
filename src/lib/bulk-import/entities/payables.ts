import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { expenseCategories, payables } from '@/lib/db/schema';
import { optionalText, required } from '@/lib/data-import/schemas';
import { isoDate, positiveMoney } from '../fields';
import { normalizeKey, selectInChunks } from '../lookup';
import type { EntityDefinition, RowDecision, RowIssue } from '../types';
import { findPropertiesByName } from './properties';

export const PayableRowSchema = z.object({
  supplier_name: required(200),
  description:   optionalText(500),
  document_ref:  optionalText(100),
  amount:        positiveMoney,
  issued_on:     isoDate,
  due_on:        isoDate,
  property_name: optionalText(200),
  category_name: optionalText(200),
}).refine((row) => row.due_on >= row.issued_on, { path: ['due_on'] });

export type PayableRow = z.infer<typeof PayableRowSchema>;

export interface PayableRefs {
  propertyIds: Map<string, string>;
  categoryIds: Map<string, string>;
  existingPayables: Map<string, string>;
}

const payableKey = (supplierName: string, documentRef: string) =>
  `${normalizeKey(supplierName)}|${normalizeKey(documentRef)}`;

async function findCategoriesByName(names: string[], orgId: string): Promise<Map<string, string>> {
  const nameKey = sql<string>`lower(${expenseCategories.name})`;
  const found = await selectInChunks(names.map(normalizeKey), (part) =>
    db.select({ id: expenseCategories.id, name: nameKey }).from(expenseCategories)
      .where(and(eq(expenseCategories.orgId, orgId), inArray(nameKey, part))));
  return new Map(found.map((row) => [row.name, row.id]));
}

async function loadPayableRefs(rows: PayableRow[], orgId: string): Promise<PayableRefs> {
  const supplierKey = sql<string>`lower(${payables.supplierName})`;
  const [propertyIds, categoryIds, existing] = await Promise.all([
    findPropertiesByName(rows.flatMap((row) => (row.property_name ? [row.property_name] : [])), orgId),
    findCategoriesByName(rows.flatMap((row) => (row.category_name ? [row.category_name] : [])), orgId),
    selectInChunks(rows.flatMap((row) => (row.document_ref ? [normalizeKey(row.supplier_name)] : [])), (part) =>
      db.select({ id: payables.id, supplierName: payables.supplierName, documentRef: payables.documentRef })
        .from(payables)
        .where(and(eq(payables.orgId, orgId), inArray(supplierKey, part)))),
  ]);
  return {
    propertyIds,
    categoryIds,
    existingPayables: new Map(existing.flatMap((payable) =>
      payable.documentRef ? [[payableKey(payable.supplierName, payable.documentRef), payable.id] as const] : [])),
  };
}

function resolveOptional(name: string | undefined, ids: Map<string, string>, field: string, issues: RowIssue[]) {
  if (!name) return undefined;
  const id = ids.get(normalizeKey(name));
  if (!id) issues.push({ field, code: 'not_found' });
  return id;
}

export function decidePayables(rows: PayableRow[], refs: PayableRefs): RowDecision[] {
  return rows.map((row) => {
    const issues: RowIssue[] = [];
    const propertyId = resolveOptional(row.property_name, refs.propertyIds, 'property_name', issues);
    const categoryId = resolveOptional(row.category_name, refs.categoryIds, 'category_name', issues);
    if (issues.length > 0) return { issues };

    const key = row.document_ref ? payableKey(row.supplier_name, row.document_ref) : crypto.randomUUID();
    const id = refs.existingPayables.get(key);
    return {
      key,
      id,
      action: id ? 'update' : 'create',
      values: {
        supplierName: row.supplier_name,
        description: row.description,
        documentRef: row.document_ref,
        amount: row.amount,
        issuedOn: row.issued_on,
        dueOn: row.due_on,
        propertyId,
        categoryId,
      },
    };
  });
}

export const payablesImport: EntityDefinition<PayableRow> = {
  columns: ['supplier_name', 'description', 'document_ref', 'amount', 'issued_on', 'due_on', 'property_name', 'category_name'],
  requiredColumns: ['supplier_name', 'amount', 'issued_on', 'due_on'],
  example: {
    supplier_name: 'Ferreteria Lima',
    description: 'Reparacion de cañeria',
    document_ref: 'F001-123',
    amount: '350.00',
    issued_on: '2026-03-01',
    due_on: '2026-03-31',
    property_name: 'Casa Miraflores',
    category_name: 'Mantenimiento',
  },
  schema: PayableRowSchema,
  table: payables,
  updateColumns: ['description', 'amount', 'issuedOn', 'dueOn', 'propertyId', 'categoryId'],
  async plan(rows, orgId) {
    return decidePayables(rows, await loadPayableRefs(rows, orgId));
  },
};
