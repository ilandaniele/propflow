import { and, count, eq, gte, lt, sum } from 'drizzle-orm';
import { db } from '@/lib/db';
import { amenityBookings, charges, payments } from '@/lib/db/schema';
import { monthBounds } from '@/lib/finance/month';
import { splitOutstanding } from '@/lib/finance/statement-outstanding';

export async function unitStanding(orgId: string, scope: { unitId: string; contractId: string }, bookedOn: string, today: string) {
  const month = monthBounds(bookedOn.slice(0, 7));
  const [[bookings], chargeRows, [paid]] = await Promise.all([
    db
      .select({ total: count() })
      .from(amenityBookings)
      .where(and(
        eq(amenityBookings.orgId, orgId),
        eq(amenityBookings.unitId, scope.unitId),
        eq(amenityBookings.status, 'confirmed'),
        gte(amenityBookings.bookedOn, month.start),
        lt(amenityBookings.bookedOn, month.end),
      )),
    db
      .select({ amount: charges.amount, dueDate: charges.dueDate })
      .from(charges)
      .where(and(eq(charges.orgId, orgId), eq(charges.contractId, scope.contractId))),
    db
      .select({ total: sum(payments.amount) })
      .from(payments)
      .where(and(eq(payments.orgId, orgId), eq(payments.contractId, scope.contractId), eq(payments.status, 'approved'))),
  ]);

  const { overdue } = splitOutstanding(
    chargeRows.map((charge) => ({ amount: Number(charge.amount), dueDate: charge.dueDate })),
    Number(paid?.total ?? 0),
    today,
    null,
  );
  return { bookingsThisMonth: bookings?.total ?? 0, overdue };
}
