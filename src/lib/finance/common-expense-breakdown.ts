import { labelCollator } from './common-charge-split';

export interface ExpenseCategoryRow {
  categoryId: string | null;
  categoryName: string | null;
  baseCents: number;
  foreignCount: number;
}

export interface ExpenseCategoryTotal {
  categoryId: string | null;
  name: string | null;
  cents: number;
}

export interface MonthExpenseBreakdown {
  categories: ExpenseCategoryTotal[];
  foreignCount: number;
}

/** Largest categories first; uncategorized expenses keep a null name so the UI can label them. */
export function toExpenseBreakdown(rows: readonly ExpenseCategoryRow[]): MonthExpenseBreakdown {
  const categories = rows
    .filter((row) => row.baseCents > 0)
    .map((row) => ({ categoryId: row.categoryId, name: row.categoryName, cents: row.baseCents }))
    .sort((a, b) => b.cents - a.cents || labelCollator.compare(a.name ?? '', b.name ?? ''));
  const foreignCount = rows.reduce((sum, row) => sum + row.foreignCount, 0);
  return { categories, foreignCount };
}

export const sumCents = (categories: readonly Pick<ExpenseCategoryTotal, 'cents'>[]) =>
  categories.reduce((sum, category) => sum + category.cents, 0);
