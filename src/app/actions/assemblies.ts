'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, requireTenant } from '@/lib/auth/guards';
import { Errors, err, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { generatePdfRateLimit, mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { hasPdfSignature } from '@/lib/contracts/pdf-bytes';
import { DOCUMENTS_BUCKET, storeDocumentFile } from '@/lib/documents/upload';
import { deleteImage } from '@/lib/storage';
import {
  AssemblyIdSchema,
  AssemblyStatusSchema,
  AssemblyVoteSchema,
  AttendanceSchema,
  CheckInSchema,
  CreateAssemblySchema,
  SaveMinutesSchema,
  UnitCoefficientsSchema,
  coefficientsFromForm,
} from '@/lib/assemblies/schemas';
import {
  attachMinutes,
  castAssemblyVote,
  insertAssembly,
  loadAssembly,
  minutesTarget,
  residentCheckIn,
  saveUnitCoefficients,
  setAssemblyStatus,
  setAttendance,
} from '@/lib/assemblies/queries';
import type { ResidentOutcome } from '@/lib/assemblies/queries';
import { toMinutesSource } from '@/lib/assemblies/summary';
import type { MinutesSource } from '@/lib/assemblies/summary';

const ADMIN_PATH = '/dashboard/assemblies';
const PORTAL_PATH = '/portal/assemblies';

function revalidateAssemblies() {
  revalidatePath(ADMIN_PATH);
  revalidatePath(`${ADMIN_PATH}/[id]`, 'page');
  revalidatePath(PORTAL_PATH);
}

function failure(scope: string, error: unknown): ActionResult<never> {
  log.error(`assemblies.${scope}_failed`, { error: error instanceof Error ? error.message : String(error) });
  return Errors.INTERNAL();
}

function residentOutcomeResult(outcome: ResidentOutcome): ActionResult {
  switch (outcome) {
    case 'saved': return ok(undefined);
    case 'forbidden_unit': return Errors.FORBIDDEN();
    case 'not_found': return Errors.NOT_FOUND();
    case 'not_open': return err('ASSEMBLY_NOT_OPEN', 'Voting is not open for this assembly.');
    case 'closed': return err('ASSEMBLY_CLOSED', 'This assembly is closed.');
    case 'already_voted': return Errors.CONFLICT('Your unit already voted on this item.');
  }
}

export async function createAssembly(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'create-assembly').success) return Errors.RATE_LIMITED();

  const parsed = CreateAssemblySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const assemblyId = await insertAssembly({
      orgId: ctx.orgId,
      createdBy: ctx.userId,
      propertyId: parsed.data.property_id,
      title: parsed.data.title,
      scheduledAt: parsed.data.scheduled_at,
      meetingUrl: parsed.data.meeting_url,
      quorumPercent: parsed.data.quorum_percent,
      agenda: parsed.data.agenda,
    });
    if (!assemblyId) return Errors.NOT_FOUND();
    log.adminAction(ctx.userId, 'create_assembly', 'assembly', assemblyId);
    revalidateAssemblies();
    return ok(undefined);
  } catch (error) {
    return failure('create', error);
  }
}

export async function changeAssemblyStatus(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'assembly-status').success) return Errors.RATE_LIMITED();

  const parsed = AssemblyStatusSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    if (!(await setAssemblyStatus(ctx.orgId, parsed.data.assembly_id, parsed.data.status))) return Errors.NOT_FOUND();
    log.adminAction(ctx.userId, `${parsed.data.status}_assembly`, 'assembly', parsed.data.assembly_id);
    revalidateAssemblies();
    return ok(undefined);
  } catch (error) {
    return failure('status', error);
  }
}

export async function recordAttendance(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'assembly-attendance').success) return Errors.RATE_LIMITED();

  const parsed = AttendanceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const outcome = await setAttendance({
      orgId: ctx.orgId,
      assemblyId: parsed.data.assembly_id,
      unitId: parsed.data.unit_id,
      present: parsed.data.present,
      recordedBy: ctx.userId,
    });
    if (outcome !== 'saved') return residentOutcomeResult(outcome);
    revalidateAssemblies();
    return ok(undefined);
  } catch (error) {
    return failure('attendance', error);
  }
}

export async function updateUnitCoefficients(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'unit-coefficients').success) return Errors.RATE_LIMITED();

  const parsed = UnitCoefficientsSchema.safeParse({ property_id: formData.get('property_id'), coefficients: coefficientsFromForm(formData) });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const updated = await saveUnitCoefficients(ctx.orgId, parsed.data.property_id, parsed.data.coefficients);
    if (updated === 0) return Errors.NOT_FOUND();
    log.adminAction(ctx.userId, 'update_unit_coefficients', 'property', parsed.data.property_id);
    revalidateAssemblies();
    return ok(undefined);
  } catch (error) {
    return failure('coefficients', error);
  }
}

export async function checkInToAssembly(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireTenant(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'assembly-check-in').success) return Errors.RATE_LIMITED();

  const parsed = CheckInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const outcome = await residentCheckIn({ orgId: ctx.orgId, assemblyId: parsed.data.assembly_id, unitId: parsed.data.unit_id, profileId: ctx.userId });
    if (outcome === 'saved') revalidateAssemblies();
    return residentOutcomeResult(outcome);
  } catch (error) {
    return failure('check_in', error);
  }
}

export async function voteOnAgendaItem(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireTenant(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'assembly-vote').success) return Errors.RATE_LIMITED();

  const parsed = AssemblyVoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  try {
    const outcome = await castAssemblyVote({
      orgId: ctx.orgId,
      assemblyId: parsed.data.assembly_id,
      agendaItemId: parsed.data.agenda_item_id,
      unitId: parsed.data.unit_id,
      profileId: ctx.userId,
      choice: parsed.data.choice,
    });
    if (outcome === 'saved') revalidateAssemblies();
    return residentOutcomeResult(outcome);
  } catch (error) {
    return failure('vote', error);
  }
}

export async function getAssemblyMinutesSource(_prev: ActionResult, formData: FormData): Promise<ActionResult<MinutesSource>> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!generatePdfRateLimit(ctx.userId).success) return Errors.RATE_LIMITED();

  const parsed = AssemblyIdSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const summary = await loadAssembly(ctx.orgId, parsed.data.assembly_id);
  if (!summary) return Errors.NOT_FOUND();
  if (summary.status !== 'closed') return Errors.CONFLICT('Close the assembly before generating the minutes.');
  return ok(toMinutesSource(summary));
}

export async function saveAssemblyMinutes(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!generatePdfRateLimit(ctx.userId).success) return Errors.RATE_LIMITED();

  const parsed = SaveMinutesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const bytes = new Uint8Array(await parsed.data.file.arrayBuffer());
  if (!hasPdfSignature(bytes)) return Errors.VALIDATION_ERROR({ formErrors: ['File is not a PDF'], fieldErrors: {} });

  try {
    const target = await minutesTarget(ctx.orgId, parsed.data.assembly_id);
    if (target === 'not_found') return Errors.NOT_FOUND();
    if (target === 'not_closed') return Errors.CONFLICT('Close the assembly before generating the minutes.');
    if (target === 'exists') return Errors.CONFLICT('Minutes were already generated.');

    const stored = await storeDocumentFile(
      { orgId: ctx.orgId, userId: ctx.userId, entity: 'property', entityId: target.propertyId, category: 'other', expiresOn: null, visibleToTenant: false },
      parsed.data.file,
      `Acta - ${target.title}`.slice(0, 200),
    );
    if ('error' in stored) return Errors.INTERNAL();
    if (!(await attachMinutes(ctx.orgId, parsed.data.assembly_id, { ...stored.row, id: stored.row.id! }))) {
      await deleteImage(DOCUMENTS_BUCKET, stored.row.storagePath).catch(() => undefined);
      return Errors.CONFLICT('Minutes were already generated.');
    }

    log.adminAction(ctx.userId, 'generate_assembly_minutes', 'assembly', parsed.data.assembly_id);
    revalidateAssemblies();
    revalidatePath('/dashboard/documents');
    return ok(undefined);
  } catch (error) {
    return failure('minutes', error);
  }
}
