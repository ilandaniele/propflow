import { getTableColumns, sql, type SQL } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { db } from '@/lib/db';

/**
 * Batch-friendly conditional insert: `INSERT ... SELECT <values> WHERE <condition>` inserts one row or none.
 * `values` are raw column values (timestamps as epoch ms, no JS defaults applied); omitted columns become NULL.
 */
export function insertWhere<T extends SQLiteTable>(table: T, values: Partial<Record<keyof T['_']['columns'] & string, unknown>>, condition: SQL) {
  const row = Object.keys(getTableColumns(table)).map((key) => sql`${(values as Record<string, unknown>)[key] ?? null}`);
  return db.insert(table).select(sql`SELECT ${sql.join(row, sql`, `)} WHERE ${condition}`);
}
