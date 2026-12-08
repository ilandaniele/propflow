import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { asBatch, chunk, rowsPerInsert } from '@/lib/db/batch';
import { charges, lateFeeSettings, lateFeeWaivers, payments, periodCloses } from '@/lib/db/schema';
import { LATE_FEE_KIND, planLateFees, type AppliedLateFee, type LedgerCharge } from './late-fee';
import { policyFromRow } from './late-fee-settings';
import { monthStart } from './rent-schedule';

const enabledOrgs = eq(lateFeeSettings.enabled, true);

function loadInputs(today: string) {
  return Promise.all([
    db.select().from(lateFeeSettings).where(enabledOrgs),
    db
      .select({
        orgId: charges.orgId,
        tenantId: charges.tenantId,
        id: charges.id,
        contractId: charges.contractId,
        description: charges.description,
        amount: charges.amount,
        dueDate: charges.dueDate,
        kind: charges.kind,
        lateFeeSourceChargeId: charges.lateFeeSourceChargeId,
        lateFeeSeq: charges.lateFeeSeq,
      })
      .from(charges)
      .innerJoin(lateFeeSettings, eq(lateFeeSettings.orgId, charges.orgId))
      .where(and(enabledOrgs, isNotNull(charges.dueDate), lte(charges.dueDate, today))),
    db
      .select({ orgId: payments.orgId, tenantId: payments.tenantId, paid: sql<number>`sum(${payments.amount})` })
      .from(payments)
      .innerJoin(lateFeeSettings, eq(lateFeeSettings.orgId, payments.orgId))
      .where(and(enabledOrgs, eq(payments.status, 'approved')))
      .groupBy(payments.orgId, payments.tenantId),
    db
      .select({ orgId: lateFeeWaivers.orgId, tenantId: lateFeeWaivers.tenantId, sourceChargeId: lateFeeWaivers.sourceChargeId, seq: lateFeeWaivers.seq, amount: lateFeeWaivers.amount })
      .from(lateFeeWaivers)
      .innerJoin(lateFeeSettings, eq(lateFeeSettings.orgId, lateFeeWaivers.orgId))
      .where(enabledOrgs),
    db.select({ orgId: periodCloses.orgId }).from(periodCloses).where(eq(periodCloses.period, today.slice(0, 7))),
  ]);
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return groups;
}

const tenantKey = (row: { orgId: string; tenantId: string }) => `${row.orgId}:${row.tenantId}`;

/** Idempotent: (source charge, period) is unique across live late fees and waivers. Skips orgs whose current period is closed. */
export async function generateLateFees(today: string): Promise<number> {
  const [settings, ledger, paidRows, waiverRows, closed] = await loadInputs(today);
  const policies = new Map(settings.map((row) => [row.orgId, policyFromRow(row)]));
  const closedOrgs = new Set(closed.map((row) => row.orgId));
  const paidByTenant = new Map(paidRows.map((row) => [tenantKey(row), Number(row.paid)]));
  const waivedByTenant = groupBy(waiverRows, tenantKey);

  const rows = [...groupBy(ledger, tenantKey)].flatMap(([key, tenantCharges]) => {
    const { orgId, tenantId } = tenantCharges[0];
    const policy = policies.get(orgId);
    if (!policy || closedOrgs.has(orgId)) return [];
    const waived: AppliedLateFee[] = (waivedByTenant.get(key) ?? []).map((row) => ({ ...row, amount: Number(row.amount) }));
    const ledgerCharges: LedgerCharge[] = tenantCharges.map((row) => ({
      ...row,
      description: row.description ?? '',
      amount: Number(row.amount),
      dueDate: row.dueDate as string,
    }));
    return planLateFees({ policy, charges: ledgerCharges, paid: paidByTenant.get(key) ?? 0, waived, today }).map((fee) => ({
      orgId,
      tenantId,
      contractId: fee.contractId,
      period: monthStart(today),
      description: fee.description,
      amount: fee.amount,
      dueDate: today,
      kind: LATE_FEE_KIND,
      lateFeeSourceChargeId: fee.sourceChargeId,
      lateFeeSeq: fee.seq,
    }));
  });

  const statements = chunk(rows, rowsPerInsert(charges)).map((part) =>
    db.insert(charges).values(part).onConflictDoNothing().returning({ id: charges.id }),
  );
  const batch = asBatch(statements);
  if (!batch) return 0;
  const results = await db.batch(batch);
  return results.reduce((total, inserted) => total + (inserted as unknown[]).length, 0);
}
