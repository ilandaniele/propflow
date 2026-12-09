import { and, asc, count, desc, eq, inArray, isNotNull, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '@/lib/db';
import { charges, expenses, fundBillings, funds, payments, properties } from '@/lib/db/schema';
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination';
import { collectedByFund, type FundKind, type FundRule } from './fund-math';

export const FUNDS_PAGE_SIZE = DEFAULT_PAGE_SIZE;
const MAX_FUND_OPTIONS = 200;
const NEVER_DUE = '9999-12-31';

const centsOf = (column: AnyColumn) => sql<number>`CAST(ROUND(CAST(${column} AS REAL) * 100) AS INTEGER)`;

export interface FundRecord {
  id: string;
  propertyId: string;
  name: string;
  kind: FundKind;
  rule: FundRule;
  percentBp: number | null;
}

const fundColumns = {
  id: funds.id,
  propertyId: funds.propertyId,
  name: funds.name,
  kind: sql<FundKind>`${funds.kind}`,
  rule: sql<FundRule>`${funds.rule}`,
  percentBp: funds.percentBp,
};

export async function findFund(orgId: string, fundId: string): Promise<FundRecord | null> {
  const [row] = await db.select(fundColumns).from(funds).where(and(eq(funds.id, fundId), eq(funds.orgId, orgId))).limit(1);
  return row ?? null;
}

export async function fundOptions(orgId: string) {
  return db
    .select({ id: funds.id, label: funds.name })
    .from(funds)
    .where(eq(funds.orgId, orgId))
    .orderBy(asc(funds.name))
    .limit(MAX_FUND_OPTIONS);
}

export async function fundIsInUse(orgId: string, fundId: string): Promise<boolean> {
  const [billing, expense] = await Promise.all([
    db.select({ id: fundBillings.id }).from(fundBillings).where(and(eq(fundBillings.orgId, orgId), eq(fundBillings.fundId, fundId))).limit(1),
    db.select({ id: expenses.id }).from(expenses).where(and(eq(expenses.orgId, orgId), eq(expenses.fundId, fundId))).limit(1),
  ]);
  return billing.length > 0 || expense.length > 0;
}

export interface FundBalance {
  billedCents: number;
  collectedCents: number;
  spentCents: number;
  balanceCents: number;
}

export type FundRow = FundRecord & FundBalance & { propertyName: string };

async function loadBalances(orgId: string, fundIds: string[]): Promise<Map<string, FundBalance>> {
  if (fundIds.length === 0) return new Map();

  const fundTenants = db
    .selectDistinct({ tenantId: charges.tenantId })
    .from(charges)
    .innerJoin(fundBillings, eq(fundBillings.id, charges.fundBillingId))
    .where(and(eq(charges.orgId, orgId), inArray(fundBillings.fundId, fundIds)));

  const [ledger, paid, spent] = await Promise.all([
    db
      .select({
        tenantId: charges.tenantId,
        cents: centsOf(charges.amount),
        dueDate: sql<string>`COALESCE(${charges.dueDate}, ${charges.period}, ${NEVER_DUE})`,
        fundId: fundBillings.fundId,
      })
      .from(charges)
      .leftJoin(fundBillings, and(eq(fundBillings.id, charges.fundBillingId), inArray(fundBillings.fundId, fundIds)))
      .where(and(eq(charges.orgId, orgId), inArray(charges.tenantId, fundTenants))),
    db
      .select({ tenantId: payments.tenantId, cents: sql<number>`SUM(${centsOf(payments.amount)})` })
      .from(payments)
      .where(and(eq(payments.orgId, orgId), eq(payments.status, 'approved'), inArray(payments.tenantId, fundTenants)))
      .groupBy(payments.tenantId),
    db
      .select({ fundId: expenses.fundId, cents: sql<number>`SUM(${centsOf(expenses.amount)})` })
      .from(expenses)
      .where(and(eq(expenses.orgId, orgId), isNotNull(expenses.fundId), inArray(expenses.fundId, fundIds)))
      .groupBy(expenses.fundId),
  ]);

  const collected = collectedByFund(ledger, new Map(paid.map((row) => [row.tenantId, Number(row.cents)])));
  const spentByFund = new Map(spent.map((row) => [row.fundId, Number(row.cents)]));
  const billed = new Map<string, number>();
  for (const row of ledger) if (row.fundId) billed.set(row.fundId, (billed.get(row.fundId) ?? 0) + row.cents);

  return new Map(fundIds.map((fundId) => {
    const collectedCents = collected.get(fundId) ?? 0;
    const spentCents = spentByFund.get(fundId) ?? 0;
    return [fundId, { billedCents: billed.get(fundId) ?? 0, collectedCents, spentCents, balanceCents: collectedCents - spentCents }];
  }));
}

export async function listFunds(orgId: string, page: number): Promise<{ items: FundRow[]; total: number }> {
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({ ...fundColumns, propertyName: properties.name })
      .from(funds)
      .innerJoin(properties, eq(properties.id, funds.propertyId))
      .where(eq(funds.orgId, orgId))
      .orderBy(desc(funds.createdAt), desc(funds.id))
      .limit(FUNDS_PAGE_SIZE)
      .offset((page - 1) * FUNDS_PAGE_SIZE),
    db.select({ total: count() }).from(funds).where(eq(funds.orgId, orgId)),
  ]);

  return { items: await withBalances(orgId, rows), total };
}

const EMPTY_BALANCE: FundBalance = { billedCents: 0, collectedCents: 0, spentCents: 0, balanceCents: 0 };

async function withBalances<T extends { id: string }>(orgId: string, rows: T[]): Promise<Array<T & FundBalance>> {
  const balances = await loadBalances(orgId, rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, ...(balances.get(row.id) ?? EMPTY_BALANCE) }));
}

/** Every fund of one property with its balance; a property holds a handful of funds, so no paging. */
export async function listPropertyFunds(orgId: string, propertyId: string): Promise<Array<FundRecord & FundBalance>> {
  const rows = await db
    .select(fundColumns)
    .from(funds)
    .where(and(eq(funds.orgId, orgId), eq(funds.propertyId, propertyId)))
    .orderBy(asc(funds.name))
    .limit(MAX_FUND_OPTIONS);
  return withBalances(orgId, rows);
}
