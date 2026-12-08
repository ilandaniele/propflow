import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { expenseCategories, expenses } from '@/lib/db/schema';
import { BASE_CURRENCY } from './currency';
import { monthBounds } from './month';
import { toExpenseBreakdown, type MonthExpenseBreakdown } from './common-expense-breakdown';

const amountCents = sql<number>`CAST(ROUND(CAST(${expenses.amount} AS REAL) * 100) AS INTEGER)`;
const isBaseCurrency = sql`${expenses.currency} = ${BASE_CURRENCY}`;

/** Ordinary building-wide expenses of a property for one month, by category. Unit-specific and fund-paid expenses are not common charges. */
export async function loadMonthCommonExpenses(orgId: string, propertyId: string, month: string): Promise<MonthExpenseBreakdown> {
  const { start, end } = monthBounds(month);
  const rows = await db
    .select({
      categoryId: expenses.categoryId,
      categoryName: expenseCategories.name,
      baseCents: sql<number>`COALESCE(SUM(CASE WHEN ${isBaseCurrency} THEN ${amountCents} ELSE 0 END), 0)`,
      foreignCount: sql<number>`COALESCE(SUM(CASE WHEN ${isBaseCurrency} THEN 0 ELSE 1 END), 0)`,
    })
    .from(expenses)
    .leftJoin(expenseCategories, and(eq(expenseCategories.id, expenses.categoryId), eq(expenseCategories.orgId, orgId)))
    .where(and(
      eq(expenses.orgId, orgId),
      eq(expenses.propertyId, propertyId),
      eq(expenses.kind, 'ordinary'),
      isNull(expenses.unitId),
      isNull(expenses.fundId),
      gte(expenses.incurredOn, start),
      lt(expenses.incurredOn, end),
    ))
    .groupBy(expenses.categoryId, expenseCategories.name);
  return toExpenseBreakdown(rows.map((row) => ({ ...row, baseCents: Number(row.baseCents), foreignCount: Number(row.foreignCount) })));
}
