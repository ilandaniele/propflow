import { and, asc, eq, exists, isNotNull, not } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { chartAccounts, journalLines, POSTING_ROLES } from '@/lib/db/schema';
import type { RoleAccounts } from './entries';
import type { AccountCreateSchema, AccountUpdateSchema } from './schemas';
import { DEFAULT_TEMPLATE, TEMPLATE_ACCOUNTS, type ChartTemplate } from './templates';

export const accountColumns = {
  id: chartAccounts.id,
  code: chartAccounts.code,
  name: chartAccounts.name,
  type: chartAccounts.type,
  postingRole: chartAccounts.postingRole,
  active: chartAccounts.active,
};

export type AccountDto = { id: string; code: string; name: string; type: string; postingRole: string | null; active: boolean };

const MAX_CHART_SIZE = 1000;

export async function listAccounts(orgId: string, page: number, pageSize: number): Promise<{ items: AccountDto[]; hasMore: boolean }> {
  const rows = await db
    .select(accountColumns)
    .from(chartAccounts)
    .where(eq(chartAccounts.orgId, orgId))
    .orderBy(asc(chartAccounts.code))
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return { items: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

/** Whole chart for pickers and reports; capped well above any real chart. */
export async function allAccounts(orgId: string): Promise<AccountDto[]> {
  return db.select(accountColumns).from(chartAccounts).where(eq(chartAccounts.orgId, orgId)).orderBy(asc(chartAccounts.code)).limit(MAX_CHART_SIZE);
}

export async function createAccount(orgId: string, input: z.infer<typeof AccountCreateSchema>): Promise<AccountDto> {
  const [row] = await db.insert(chartAccounts).values({ orgId, ...input }).returning(accountColumns);
  return row;
}

export async function updateAccount(orgId: string, id: string, patch: z.infer<typeof AccountUpdateSchema>): Promise<AccountDto | null> {
  const [row] = await db
    .update(chartAccounts)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(chartAccounts.id, id), eq(chartAccounts.orgId, orgId)))
    .returning(accountColumns);
  return row ?? null;
}

/** Deletes an account nothing has been booked to; used accounts are deactivated instead. */
export async function deleteAccount(orgId: string, id: string): Promise<'deleted' | 'in_use' | 'not_found'> {
  const used = db.select({ id: journalLines.id }).from(journalLines).where(eq(journalLines.accountId, chartAccounts.id));
  const [deleted, found] = await db.batch([
    db.delete(chartAccounts)
      .where(and(eq(chartAccounts.id, id), eq(chartAccounts.orgId, orgId), not(exists(used))))
      .returning({ id: chartAccounts.id }),
    db.select({ id: chartAccounts.id }).from(chartAccounts).where(and(eq(chartAccounts.id, id), eq(chartAccounts.orgId, orgId))),
  ]);
  if (deleted.length > 0) return 'deleted';
  return found.length > 0 ? 'in_use' : 'not_found';
}

/** Adds the template's accounts; codes or posting roles the org already has are kept as they are. */
export async function seedTemplate(orgId: string, template: ChartTemplate): Promise<number> {
  const rows = TEMPLATE_ACCOUNTS[template].map((account) => ({ orgId, postingRole: null, ...account }));
  const statements = chunk(rows, rowsPerInsert(chartAccounts)).map((part) =>
    db.insert(chartAccounts).values(part).onConflictDoNothing().returning({ id: chartAccounts.id }),
  );
  const batch = asBatch(statements);
  if (!batch) return 0;
  const results = (await db.batch(batch)) as Array<Array<{ id: string }>>;
  return results.reduce((sum, inserted) => sum + inserted.length, 0);
}

/** Active accounts assigned to each posting role, or null when any role is unassigned. */
export async function roleAccounts(orgId: string): Promise<RoleAccounts | null> {
  const rows = await db
    .select({ id: chartAccounts.id, postingRole: chartAccounts.postingRole })
    .from(chartAccounts)
    .where(and(eq(chartAccounts.orgId, orgId), isNotNull(chartAccounts.postingRole), eq(chartAccounts.active, true)));
  const byRole = new Map(rows.map((row) => [row.postingRole, row.id]));
  if (!POSTING_ROLES.every((role) => byRole.has(role))) return null;
  return Object.fromEntries(POSTING_ROLES.map((role) => [role, byRole.get(role)!])) as RoleAccounts;
}

/** Role accounts, seeding the default template first for an org that has no chart yet. */
export async function ensureRoleAccounts(orgId: string): Promise<RoleAccounts | null> {
  const accounts = await roleAccounts(orgId);
  if (accounts) return accounts;
  const [any] = await db.select({ id: chartAccounts.id }).from(chartAccounts).where(eq(chartAccounts.orgId, orgId)).limit(1);
  if (any) return null;
  await seedTemplate(orgId, DEFAULT_TEMPLATE);
  return roleAccounts(orgId);
}
