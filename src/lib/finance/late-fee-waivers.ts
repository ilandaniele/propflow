import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { charges, lateFeeWaivers, profiles } from '@/lib/db/schema';
import { LATE_FEE_KIND } from './late-fee';

export async function findLateFeeCharge(orgId: string, chargeId: string) {
  const [row] = await db
    .select({
      id: charges.id,
      contractId: charges.contractId,
      tenantId: charges.tenantId,
      amount: charges.amount,
      description: charges.description,
      dueDate: charges.dueDate,
      sourceChargeId: charges.lateFeeSourceChargeId,
      seq: charges.lateFeeSeq,
    })
    .from(charges)
    .where(and(eq(charges.id, chargeId), eq(charges.orgId, orgId), eq(charges.kind, LATE_FEE_KIND)))
    .limit(1);
  return row;
}

type LateFeeCharge = NonNullable<Awaited<ReturnType<typeof findLateFeeCharge>>>;

/** The waiver keeps (source, seq) so the cron never charges that period again; the charge leaves the ledger. */
export async function waiveLateFeeCharge(orgId: string, charge: LateFeeCharge, waivedBy: string, reason: string): Promise<void> {
  await db.batch([
    db.insert(lateFeeWaivers).values({
      orgId,
      sourceChargeId: charge.sourceChargeId as string,
      contractId: charge.contractId,
      tenantId: charge.tenantId,
      seq: charge.seq as number,
      amount: charge.amount,
      description: charge.description,
      reason,
      waivedBy,
    }),
    db.delete(charges).where(and(eq(charges.id, charge.id), eq(charges.orgId, orgId))),
  ]);
}

export async function listLateFeeWaivers(orgId: string, tenantId: string) {
  return db
    .select({
      id: lateFeeWaivers.id,
      amount: lateFeeWaivers.amount,
      description: lateFeeWaivers.description,
      reason: lateFeeWaivers.reason,
      waivedAt: lateFeeWaivers.waivedAt,
      waivedByName: profiles.fullName,
    })
    .from(lateFeeWaivers)
    .leftJoin(profiles, eq(profiles.id, lateFeeWaivers.waivedBy))
    .where(and(eq(lateFeeWaivers.orgId, orgId), eq(lateFeeWaivers.tenantId, tenantId)))
    .orderBy(desc(lateFeeWaivers.waivedAt))
    .limit(50);
}
