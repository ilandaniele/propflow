/**
 * src/lib/dashboard/rent-collected.ts
 *
 * "Rent collected" = approved payments whose paid_at falls in one month,
 * optionally for one property. The panel KPI and the per-unit detail page
 * share `collectedPaymentsWhere`, so both always add up to the same figure.
 * Month bounds come from lib/finance/month.ts (UTC), the same calendar the
 * Payments page buckets its monthly trend with.
 */

import { z } from 'zod';
import { and, asc, eq, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { properties } from '@/lib/db/schema';
import { currentMonth, monthBounds, MONTH_PATTERN } from '@/lib/finance/month';

export type RentCollectedFilter = { month: string; propertyId?: string };

export type OrgProperty = { id: string; name: string };

export type RentCollectedUnitRow = {
  unitId: string;
  unitLabel: string;
  propertyName: string;
  collected: number;
};

const MAX_PROPERTIES = 200;

const RentCollectedParamsSchema = z.object({
  month: z.string().regex(MONTH_PATTERN).optional().catch(undefined),
  property: z.string().min(1).max(64).optional().catch(undefined),
  detail: z.literal('units').optional().catch(undefined),
});

/** Search params to a filter: invalid values fall back to the current month / all properties. */
export async function resolveRentCollectedFilter(
  orgId: string,
  rawParams: Record<string, string | string[] | undefined>,
  now: Date = new Date(),
): Promise<{ filter: RentCollectedFilter; properties: OrgProperty[]; showUnits: boolean }> {
  const params = RentCollectedParamsSchema.parse(rawParams);
  const orgProperties = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(eq(properties.orgId, orgId))
    .orderBy(asc(properties.name))
    .limit(MAX_PROPERTIES);
  const propertyId = orgProperties.find((p) => p.id === params.property)?.id;
  return {
    filter: { month: params.month ?? currentMonth(now), propertyId },
    properties: orgProperties,
    showUnits: params.detail === 'units',
  };
}

/** Link to the per-unit section of the panel, keeping the active month/property. */
export function rentCollectedDetailHref({ month, propertyId }: RentCollectedFilter): string {
  const query = new URLSearchParams({ month });
  if (propertyId) query.set('property', propertyId);
  query.set('detail', 'units');
  return `/dashboard?${query}#rent-collected-units`;
}

/** WHERE for `payments pay` rows counted as rent collected in the filter's month/property. */
export function collectedPaymentsWhere(orgId: string, { month, propertyId }: RentCollectedFilter): SQL {
  const { start, end } = monthBounds(month);
  const conditions = [
    sql`pay.org_id = ${orgId}`,
    sql`pay.status = 'approved'`,
    sql`pay.paid_at >= ${start}`,
    sql`pay.paid_at < ${end}`,
  ];
  if (propertyId) {
    conditions.push(sql`pay.contract_id IN (
      SELECT c.id FROM contracts c JOIN units un ON un.id = c.unit_id
       WHERE c.org_id = ${orgId} AND un.org_id = ${orgId} AND un.property_id = ${propertyId})`);
  }
  return and(...conditions)!;
}

/** Collected amount per unit for the filter's month/property, in one org-scoped statement. */
export async function getRentCollectedByUnit(orgId: string, filter: RentCollectedFilter): Promise<RentCollectedUnitRow[]> {
  const rows = await db.all<{
    unit_id: string; unit_label: string; property_name: string; collected: number;
  }>(sql`
    SELECT un.id AS unit_id, un.label AS unit_label, pr.name AS property_name,
           SUM(CAST(pay.amount AS REAL)) AS collected
      FROM payments pay
      JOIN contracts c ON c.id = pay.contract_id AND c.org_id = ${orgId}
      JOIN units un ON un.id = c.unit_id AND un.org_id = ${orgId}
      JOIN properties pr ON pr.id = un.property_id AND pr.org_id = ${orgId}
     WHERE ${collectedPaymentsWhere(orgId, filter)}
     GROUP BY un.id
     ORDER BY pr.name, un.label
  `);
  return rows.map((r) => ({
    unitId: r.unit_id,
    unitLabel: r.unit_label,
    propertyName: r.property_name,
    collected: Number(r.collected),
  }));
}
