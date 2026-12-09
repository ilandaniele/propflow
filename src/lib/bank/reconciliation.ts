import { and, desc, eq, exists, inArray, not, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { scheduleReceiptNotices } from '@/lib/receipts/receipt-notice';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { isUniqueViolation } from '@/lib/db/errors';
import { bankImports, bankLines, contracts, payments, tenants } from '@/lib/db/schema';
import { findClosedPeriods } from '@/lib/period-close/queries';
import { periodOf } from '@/lib/period-close/schemas';
import { MAX_STATEMENT_LINES, type StatementLine } from './parse-statement';
import { autoMatches } from './match-math';

const LIST_LIMIT = 200;
const CANDIDATE_LIMIT = 500;
const IDS_PER_STATEMENT = 90;
const OPEN_PAYMENT_STATUSES = ['pending', 'under_review'];
const AUTO_MATCH_CURRENCY = 'PEN';
const AUTO_MATCH_METHOD = 'transfer';
const AUTO_MATCH_MOVEMENTS = ['payment', 'partial_payment', 'deposit'];

export type ImportResult = { importId: string; inserted: number; duplicates: number };
export type AutoMatchResult = { approvedIds: string[]; truncated: boolean };
export type MatchResult =
  | { status: 'not_found' }
  | { status: 'conflict' }
  | { status: 'rejected' }
  | { status: 'period_closed'; period: string }
  | { status: 'done'; approvedIds: string[] };
export type CreateFromLineResult =
  | { status: 'not_found' }
  | { status: 'conflict' }
  | { status: 'period_closed'; period: string }
  | { status: 'done'; paymentId: string };

export async function importBankLines(orgId: string, createdBy: string, fileName: string, lines: StatementLine[]): Promise<ImportResult> {
  const [row] = await db.insert(bankImports)
    .values({ orgId, fileName: fileName.slice(0, 200), lineCount: lines.length, createdBy })
    .returning({ id: bankImports.id });

  const values = lines.map((line) => ({ orgId, importId: row.id, ...line }));
  const statements = chunk(values, rowsPerInsert(bankLines)).map((part) =>
    db.insert(bankLines).values(part).onConflictDoNothing().returning({ id: bankLines.id }),
  );
  const batch = asBatch(statements);
  const results = batch ? ((await db.batch(batch)) as { id: string }[][]) : [];
  const inserted = results.reduce((total, part) => total + part.length, 0);
  return { importId: row.id, inserted, duplicates: lines.length - inserted };
}

const lineColumns = {
  id: bankLines.id,
  postedOn: bankLines.postedOn,
  description: bankLines.description,
  reference: bankLines.reference,
  amount: bankLines.amount,
  status: bankLines.status,
  paymentId: bankLines.paymentId,
};

export function listBankLines(orgId: string, status: 'unmatched' | 'matched' | 'ignored', limit = LIST_LIMIT) {
  return db.select(lineColumns)
    .from(bankLines)
    .where(and(eq(bankLines.orgId, orgId), eq(bankLines.status, status)))
    .orderBy(desc(bankLines.postedOn))
    .limit(limit);
}

function openPayments(orgId: string, conditions: SQL[], limit: number) {
  return db.select({
    id: payments.id,
    amount: payments.amount,
    paidAt: payments.paidAt,
    reference: payments.reference,
    tenantName: tenants.fullName,
  })
    .from(payments)
    .innerJoin(tenants, eq(tenants.id, payments.tenantId))
    .where(and(eq(payments.orgId, orgId), inArray(payments.status, OPEN_PAYMENT_STATUSES), ...conditions))
    .orderBy(desc(payments.paidAt))
    .limit(limit);
}

export function openPaymentCandidates(orgId: string) {
  return openPayments(orgId, [], CANDIDATE_LIMIT);
}

function autoMatchPayments(orgId: string) {
  return openPayments(orgId, [
    eq(payments.currency, AUTO_MATCH_CURRENCY),
    eq(payments.method, AUTO_MATCH_METHOD),
    inArray(payments.movementType, AUTO_MATCH_MOVEMENTS),
  ], CANDIDATE_LIMIT + 1);
}

export function activeContractOptions(orgId: string) {
  return db.select({ id: contracts.id, tenantName: tenants.fullName })
    .from(contracts)
    .innerJoin(tenants, eq(tenants.id, contracts.tenantId))
    .where(and(eq(contracts.orgId, orgId), eq(contracts.status, 'active')))
    .orderBy(tenants.fullName)
    .limit(CANDIDATE_LIMIT);
}

async function findOpenLine(orgId: string, lineId: string) {
  const [line] = await db.select(lineColumns)
    .from(bankLines)
    .where(and(eq(bankLines.id, lineId), eq(bankLines.orgId, orgId), eq(bankLines.status, 'unmatched')))
    .limit(1);
  return line;
}

async function linkLine(orgId: string, lineId: string, paymentId: string, userId: string): Promise<boolean> {
  try {
    const rows = await db.update(bankLines)
      .set({ status: 'matched', paymentId, resolvedBy: userId, resolvedAt: new Date() })
      .where(and(eq(bankLines.id, lineId), eq(bankLines.orgId, orgId), eq(bankLines.status, 'unmatched')))
      .returning({ id: bankLines.id });
    return rows.length === 1;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/** Links the line and, for an open payment, approves it in one batch; nothing is written when a guard no longer holds. */
export async function matchBankLine(orgId: string, userId: string, lineId: string, paymentId: string): Promise<MatchResult> {
  const [line, [payment]] = await Promise.all([
    findOpenLine(orgId, lineId),
    db.select({ id: payments.id, status: payments.status, paidAt: payments.paidAt })
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.orgId, orgId)))
      .limit(1),
  ]);
  if (!line || !payment) return { status: 'not_found' };
  if (payment.status === 'rejected') return { status: 'rejected' };
  const needsApproval = OPEN_PAYMENT_STATUSES.includes(payment.status);
  if (!needsApproval && payment.status !== 'approved') return { status: 'conflict' };
  if (needsApproval) {
    const [closedPeriod] = await findClosedPeriods(orgId, [payment.paidAt]);
    if (closedPeriod) return { status: 'period_closed', period: closedPeriod };
  }

  const now = new Date();
  const linkLineUpdate = db.update(bankLines)
    .set({ status: 'matched', paymentId, resolvedBy: userId, resolvedAt: now })
    .where(and(
      eq(bankLines.id, lineId),
      eq(bankLines.orgId, orgId),
      eq(bankLines.status, 'unmatched'),
      not(exists(db.select({ id: bankLines.id }).from(bankLines).where(eq(bankLines.paymentId, paymentId)))),
      exists(db.select({ id: payments.id }).from(payments).where(and(
        eq(payments.id, paymentId),
        eq(payments.orgId, orgId),
        inArray(payments.status, needsApproval ? OPEN_PAYMENT_STATUSES : ['approved']),
      ))),
    ))
    .returning({ id: bankLines.id });
  const linkedLine = db.select({ id: bankLines.id })
    .from(bankLines)
    .where(and(eq(bankLines.paymentId, payments.id), eq(bankLines.orgId, orgId), eq(bankLines.status, 'matched')));
  const approvePayment = db.update(payments)
    .set({ status: 'approved', approvedBy: userId, approvedAt: now, updatedAt: now })
    .where(and(eq(payments.id, paymentId), eq(payments.orgId, orgId), inArray(payments.status, OPEN_PAYMENT_STATUSES), exists(linkedLine)))
    .returning({ id: payments.id });

  let results: { id: string }[][];
  try {
    results = (await db.batch(needsApproval ? [linkLineUpdate, approvePayment] : [linkLineUpdate])) as { id: string }[][];
  } catch (error) {
    if (isUniqueViolation(error)) return { status: 'conflict' };
    throw error;
  }
  if (results[0].length === 0) return { status: 'conflict' };
  return { status: 'done', approvedIds: (results[1] ?? []).map((row) => row.id) };
}

export async function createPaymentFromLine(orgId: string, userId: string, lineId: string, contractId: string): Promise<CreateFromLineResult> {
  const [line, [contract]] = await Promise.all([
    findOpenLine(orgId, lineId),
    db.select({ id: contracts.id, tenantId: contracts.tenantId, tenantName: tenants.fullName })
      .from(contracts)
      .innerJoin(tenants, eq(tenants.id, contracts.tenantId))
      .where(and(eq(contracts.id, contractId), eq(contracts.orgId, orgId)))
      .limit(1),
  ]);
  if (!line || !contract) return { status: 'not_found' };
  const [closedPeriod] = await findClosedPeriods(orgId, [line.postedOn]);
  if (closedPeriod) return { status: 'period_closed', period: closedPeriod };

  const now = new Date();
  const [payment] = await db.insert(payments).values({
    orgId,
    contractId,
    tenantId: contract.tenantId,
    tenantName: contract.tenantName,
    amount: line.amount,
    paidAt: line.postedOn,
    method: 'transfer',
    status: 'approved',
    approvedBy: userId,
    approvedAt: now,
    reference: line.reference,
  }).returning({ id: payments.id });

  if (!(await linkLine(orgId, lineId, payment.id, userId))) {
    await db.delete(payments).where(eq(payments.id, payment.id));
    return { status: 'conflict' };
  }
  await scheduleReceiptNotices(orgId, [payment.id]);
  return { status: 'done', paymentId: payment.id };
}

export async function setBankLineIgnored(orgId: string, userId: string, lineId: string, ignored: boolean): Promise<boolean> {
  const from = ignored ? 'unmatched' : 'ignored';
  const rows = await db.update(bankLines)
    .set(ignored ? { status: 'ignored', resolvedBy: userId, resolvedAt: new Date() } : { status: 'unmatched', resolvedBy: null, resolvedAt: null })
    .where(and(eq(bankLines.id, lineId), eq(bankLines.orgId, orgId), eq(bankLines.status, from)))
    .returning({ id: bankLines.id });
  return rows.length === 1;
}

const sameCents = (left: AnyColumn, right: AnyColumn) => sql`ROUND(CAST(${left} AS REAL) * 100) = ROUND(CAST(${right} AS REAL) * 100)`;

/** Links lines to open payments and approves them; returns the ids approved, or refuses when a query hit its limit. */
export async function autoMatchBankLines(orgId: string, userId: string): Promise<AutoMatchResult> {
  const [lines, candidates] = await Promise.all([listBankLines(orgId, 'unmatched', MAX_STATEMENT_LINES + 1), autoMatchPayments(orgId)]);
  if (lines.length > MAX_STATEMENT_LINES || candidates.length > CANDIDATE_LIMIT) return { approvedIds: [], truncated: true };

  const paidAtById = new Map(candidates.map((candidate) => [candidate.id, candidate.paidAt]));
  const matches = autoMatches(lines, candidates);
  const closed = await findClosedPeriods(orgId, matches.map((match) => paidAtById.get(match.paymentId)));
  const pairs = matches.filter((match) => !closed.has(periodOf(paidAtById.get(match.paymentId)!)));
  const now = new Date();
  const lineUpdates = pairs.map(({ lineId, paymentId }) =>
    db.update(bankLines)
      .set({ status: 'matched', paymentId, resolvedBy: userId, resolvedAt: now })
      .where(and(
        eq(bankLines.id, lineId),
        eq(bankLines.orgId, orgId),
        eq(bankLines.status, 'unmatched'),
        not(exists(db.select({ id: bankLines.id }).from(bankLines).where(eq(bankLines.paymentId, paymentId)))),
        exists(db.select({ id: payments.id }).from(payments).where(and(
          eq(payments.id, paymentId),
          eq(payments.orgId, orgId),
          inArray(payments.status, OPEN_PAYMENT_STATUSES),
          sameCents(payments.amount, bankLines.amount),
        ))),
      ))
      .returning({ id: bankLines.id }),
  );
  const linkedLine = db.select({ id: bankLines.id })
    .from(bankLines)
    .where(and(eq(bankLines.paymentId, payments.id), eq(bankLines.orgId, orgId), eq(bankLines.status, 'matched')));
  const paymentUpdates = chunk(pairs.map((pair) => pair.paymentId), IDS_PER_STATEMENT).map((ids) =>
    db.update(payments)
      .set({ status: 'approved', approvedBy: userId, approvedAt: now, updatedAt: now })
      .where(and(inArray(payments.id, ids), eq(payments.orgId, orgId), inArray(payments.status, OPEN_PAYMENT_STATUSES), exists(linkedLine)))
      .returning({ id: payments.id }),
  );
  const batch = asBatch([...lineUpdates, ...paymentUpdates]);
  if (!batch) return { approvedIds: [], truncated: false };
  const results = (await db.batch(batch)) as { id: string }[][];
  return { approvedIds: results.slice(lineUpdates.length).flat().map((row) => row.id), truncated: false };
}
