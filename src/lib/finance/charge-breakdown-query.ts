import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { properties, units } from '@/lib/db/schema';
import { buildChargeBreakdown, RENT_CONCEPT } from './charge-breakdown';

export type ChargeBreakdownFilter = { year: number; propertyId?: string; unitId?: string };

type CellRow = { concept: string; month: number | string; total: number | string };

const UNIT_OPTIONS_LIMIT = 1000;

function unitScope({ propertyId, unitId }: ChargeBreakdownFilter) {
  return sql.join([
    propertyId ? sql`and u.property_id = ${propertyId}` : sql``,
    unitId ? sql`and u.id = ${unitId}` : sql``,
  ], sql` `);
}

/**
 * One query: tenant charges (rent, common charges, utility splits, platform
 * additional charges) plus imported additional charges that have no twin row
 * in `charges`. Utility split descriptions end in " YYYY-MM"; that suffix is
 * dropped so each service is one concept across the year.
 */
export async function chargeBreakdown(orgId: string, filter: ChargeBreakdownFilter) {
  const { year } = filter;
  const scope = unitScope(filter);
  const cells = await db.execute<CellRow>(sql`
    select concept, month, sum(amount) as total from (
      select
        case
          when c.kind = 'rent' then ${RENT_CONCEPT}
          when c.description glob '* [0-9][0-9][0-9][0-9]-[0-9][0-9]' then substr(c.description, 1, length(c.description) - 8)
          else coalesce(c.description, '')
        end as concept,
        cast(substr(coalesce(c.period, c.due_date), 6, 2) as integer) as month,
        cast(c.amount as real) as amount
      from charges c
      join contracts k on k.id = c.contract_id and k.org_id = c.org_id
      join units u on u.id = k.unit_id and u.org_id = c.org_id
      where c.org_id = ${orgId}
        and coalesce(c.period, c.due_date) >= ${`${year}-01-01`}
        and coalesce(c.period, c.due_date) < ${`${year + 1}-01-01`}
        ${scope}
      union all
      select
        coalesce(nullif(ac.description, ''), cc.description, '') as concept,
        cast(ac.mes as integer) as month,
        cast(ac.amount as real) as amount
      from additional_charges ac
      join contracts k on k.id = ac.contract_id and k.org_id = ac.org_id
      join units u on u.id = k.unit_id and u.org_id = ac.org_id
      left join charge_concepts cc on cc.id = ac.concept_id and cc.org_id = ac.org_id
      where ac.org_id = ${orgId}
        and ac.anio = ${year}
        ${scope}
        and not exists (
          select 1 from charges twin
          where twin.org_id = ac.org_id
            and twin.contract_id = ac.contract_id
            and twin.kind is null
            and twin.period = printf('%04d-%02d-01', ac.anio, cast(ac.mes as integer))
            and cast(twin.amount as real) = cast(ac.amount as real)
            and coalesce(twin.description, '') = coalesce(ac.description, '')
        )
    )
    group by concept, month
  `);
  return buildChargeBreakdown(cells.map((cell) => ({ concept: cell.concept, month: Number(cell.month), total: Number(cell.total) })));
}

export async function unitOptions(orgId: string) {
  return db
    .select({ id: units.id, label: units.label, propertyId: units.propertyId, propertyName: properties.name })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(eq(units.orgId, orgId))
    .orderBy(asc(properties.name), asc(units.label))
    .limit(UNIT_OPTIONS_LIMIT);
}
