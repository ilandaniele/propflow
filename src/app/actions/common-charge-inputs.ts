'use server';

import { revalidatePath } from 'next/cache';
import type { z } from 'zod';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import type { ActionResult } from '@/lib/errors';
import {
  MonthExpensesSchema,
  PropertyUnitsSchema,
  SaveUnitAreasSchema,
  type MonthExpensesInput,
  type PropertyUnitsInput,
  type SaveUnitAreasInput,
} from '@/lib/schemas/common-charge-inputs';
import { loadMonthCommonExpenses } from '@/lib/finance/common-expenses';
import { listUnitAreas, saveUnitAreas, type UnitArea } from '@/lib/finance/unit-areas';
import type { MonthExpenseBreakdown } from '@/lib/finance/common-expense-breakdown';

type Authorized<T> = { ok: true; userId: string; orgId: string; data: T } | { ok: false; result: ActionResult<never> };

async function authorize<S extends z.ZodType>(schema: S, input: unknown, action: string): Promise<Authorized<z.output<S>>> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return { ok: false, result: Errors.UNAUTHORIZED() }; }

  if (!mutationRateLimit(ctx.userId, action).success) return { ok: false, result: Errors.RATE_LIMITED() };

  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, result: Errors.VALIDATION_ERROR(parsed.error.flatten()) };
  return { ok: true, userId: ctx.userId, orgId: ctx.orgId, data: parsed.data };
}

async function guarded<T>(label: string, run: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  try {
    return await run();
  } catch (e) {
    log.error(`[${label}] db error`, { code: e instanceof Error ? e.message : String(e) });
    return Errors.INTERNAL();
  }
}

export async function loadMonthExpenses(input: MonthExpensesInput): Promise<ActionResult<MonthExpenseBreakdown>> {
  const auth = await authorize(MonthExpensesSchema, input, 'load-month-expenses');
  if (!auth.ok) return auth.result;
  const { property_id, month } = auth.data;
  return guarded('loadMonthExpenses', async () => ok(await loadMonthCommonExpenses(auth.orgId, property_id, month)));
}

export async function loadUnitAreas(input: PropertyUnitsInput): Promise<ActionResult<UnitArea[]>> {
  const auth = await authorize(PropertyUnitsSchema, input, 'load-unit-areas');
  if (!auth.ok) return auth.result;
  return guarded('loadUnitAreas', async () => ok(await listUnitAreas(auth.orgId, auth.data.property_id)));
}

export async function updateUnitAreas(input: SaveUnitAreasInput): Promise<ActionResult<{ saved: number }>> {
  const auth = await authorize(SaveUnitAreasSchema, input, 'update-unit-areas');
  if (!auth.ok) return auth.result;
  const { property_id, units } = auth.data;

  const outcome = await guarded('updateUnitAreas', async () => ok(await saveUnitAreas(
    auth.orgId,
    property_id,
    units.map((unit) => ({ unitId: unit.unit_id, areaM2: unit.area_m2 })),
  )));
  if (outcome.error) return { error: outcome.error };
  if (outcome.data === 'not_found') return Errors.NOT_FOUND();

  log.adminAction(auth.userId, 'update_unit_areas', 'unit', property_id);
  await recordActivity({ orgId: auth.orgId, actorId: auth.userId, action: 'unit_areas_updated', resourceType: 'property', resourceId: property_id, summary: `units: ${units.length}` });
  revalidatePath('/dashboard/units');
  revalidatePath('/dashboard/additional-charges');
  return ok({ saved: units.length });
}
