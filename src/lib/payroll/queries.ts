import { and, asc, count, eq, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '@/lib/db';
import { documents, payrollCollaborators, payrollRecords, properties } from '@/lib/db/schema';
import { BASE_CURRENCY } from '@/lib/finance/currency';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination';

export const PAYROLL_PAGE_SIZE = DEFAULT_PAGE_SIZE;

const centsOf = (column: AnyColumn) => sql<number>`CAST(ROUND(CAST(${column} AS REAL) * 100) AS INTEGER)`;

export async function findCollaborator(orgId: string, collaboratorId: string) {
  const [row] = await db
    .select({
      id: payrollCollaborators.id,
      propertyId: payrollCollaborators.propertyId,
      fullName: payrollCollaborators.fullName,
      currency: payrollCollaborators.currency,
      active: payrollCollaborators.active,
    })
    .from(payrollCollaborators)
    .where(and(eq(payrollCollaborators.id, collaboratorId), eq(payrollCollaborators.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export async function findPayrollRecord(orgId: string, recordId: string) {
  const [row] = await db
    .select({ id: payrollRecords.id, period: payrollRecords.period, expenseId: payrollRecords.expenseId })
    .from(payrollRecords)
    .where(and(eq(payrollRecords.id, recordId), eq(payrollRecords.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export async function findPayrollReceipt(orgId: string, recordId: string) {
  const [row] = await db
    .select({ storagePath: documents.storagePath })
    .from(payrollRecords)
    .innerJoin(documents, and(eq(documents.id, payrollRecords.documentId), eq(documents.orgId, orgId)))
    .where(and(eq(payrollRecords.id, recordId), eq(payrollRecords.orgId, orgId)))
    .limit(1);
  return row ?? null;
}

export async function listCollaborators(orgId: string, month: string, page: number) {
  const [items, [{ total }]] = await Promise.all([
    db
      .select({
        id: payrollCollaborators.id,
        propertyName: properties.name,
        fullName: payrollCollaborators.fullName,
        position: payrollCollaborators.position,
        documentNumber: payrollCollaborators.documentNumber,
        startDate: payrollCollaborators.startDate,
        baseSalary: payrollCollaborators.baseSalary,
        currency: payrollCollaborators.currency,
        active: payrollCollaborators.active,
        recordId: payrollRecords.id,
        grossAmount: payrollRecords.grossAmount,
        bonuses: payrollRecords.bonuses,
        deductions: payrollRecords.deductions,
        totalAmount: payrollRecords.totalAmount,
        paidOn: payrollRecords.paidOn,
        hasReceipt: sql<number>`${payrollRecords.documentId} IS NOT NULL`,
      })
      .from(payrollCollaborators)
      .innerJoin(properties, eq(properties.id, payrollCollaborators.propertyId))
      .leftJoin(payrollRecords, and(eq(payrollRecords.collaboratorId, payrollCollaborators.id), eq(payrollRecords.period, month)))
      .where(eq(payrollCollaborators.orgId, orgId))
      .orderBy(asc(properties.name), asc(payrollCollaborators.fullName), asc(payrollCollaborators.id))
      .limit(PAYROLL_PAGE_SIZE)
      .offset((page - 1) * PAYROLL_PAGE_SIZE),
    db.select({ total: count() }).from(payrollCollaborators).where(eq(payrollCollaborators.orgId, orgId)),
  ]);
  return { items, total };
}

export type CollaboratorRow = Awaited<ReturnType<typeof listCollaborators>>['items'][number];

export function payrollTotalsByProperty(orgId: string, month: string) {
  return db
    .select({
      propertyName: properties.name,
      currency: payrollRecords.currency,
      cents: sql<number>`SUM(${centsOf(payrollRecords.totalAmount)})`,
    })
    .from(payrollRecords)
    .innerJoin(payrollCollaborators, eq(payrollCollaborators.id, payrollRecords.collaboratorId))
    .innerJoin(properties, eq(properties.id, payrollCollaborators.propertyId))
    .where(and(eq(payrollRecords.orgId, orgId), eq(payrollRecords.period, month)))
    .groupBy(properties.id, payrollRecords.currency)
    .orderBy(asc(properties.name));
}

export async function payrollMonthTotal(orgId: string, propertyId: string, month: string) {
  const [row] = await db
    .select({
      cents: sql<number>`COALESCE(SUM(CASE WHEN ${payrollRecords.currency} = ${BASE_CURRENCY} THEN ${centsOf(payrollRecords.totalAmount)} ELSE 0 END), 0)`,
      foreignRecords: sql<number>`COALESCE(SUM(CASE WHEN ${payrollRecords.currency} = ${BASE_CURRENCY} THEN 0 ELSE 1 END), 0)`,
    })
    .from(payrollRecords)
    .innerJoin(payrollCollaborators, eq(payrollCollaborators.id, payrollRecords.collaboratorId))
    .where(and(
      eq(payrollRecords.orgId, orgId),
      eq(payrollRecords.period, month),
      eq(payrollCollaborators.propertyId, propertyId),
    ));
  return { cents: Number(row?.cents ?? 0), hasForeignCurrency: Number(row?.foreignRecords ?? 0) > 0 };
}
