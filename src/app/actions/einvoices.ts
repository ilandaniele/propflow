'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { Errors, err, ok, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { CreditNoteSchema, EinvoiceSettingsSchema, EmitEinvoiceSchema, SiiCredentialsSchema } from '@/lib/schemas/einvoice';
import { createCreditNote, emitEinvoice } from '@/lib/einvoice/emit';
import { saveEinvoiceSettings } from '@/lib/einvoice/settings';

const EINVOICES_PATH = '/dashboard/einvoices';
const NOT_CONFIGURED = () => err('CONFLICT', 'SII credentials not configured', { reason: 'not_configured' });

async function adminWithinLimit(key: string) {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return { error: Errors.UNAUTHORIZED() }; }
  if (!mutationRateLimit(ctx.userId, key).success) return { error: Errors.RATE_LIMITED() };
  return { ctx };
}

const errorCode = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function emitEinvoiceAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const { ctx, error } = await adminWithinLimit('einvoice_emit');
  if (error) return error;

  const parsed = EmitEinvoiceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  let outcome;
  try {
    outcome = await emitEinvoice(ctx.orgId, parsed.data);
  } catch (e) {
    log.error('[emitEinvoiceAction] failed', { code: errorCode(e) });
    return Errors.INTERNAL();
  }

  if (outcome.kind === 'not_found') return Errors.NOT_FOUND();
  if (outcome.kind === 'not_configured') return NOT_CONFIGURED();
  if (outcome.kind === 'already_emitted') return Errors.CONFLICT('Charge already has an electronic document');
  if (outcome.kind === 'invalid_customer') {
    return err('VALIDATION_ERROR', 'Invalid customer document', { reason: outcome.reason });
  }

  log.adminAction(ctx.userId, 'emit_einvoice', 'einvoice', outcome.id);
  revalidatePath(EINVOICES_PATH);
  return ok(undefined);
}

export async function createCreditNoteAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const { ctx, error } = await adminWithinLimit('einvoice_credit_note');
  if (error) return error;

  const parsed = CreditNoteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  let outcome;
  try {
    outcome = await createCreditNote(ctx.orgId, parsed.data.einvoice_id);
  } catch (e) {
    log.error('[createCreditNoteAction] failed', { code: errorCode(e) });
    return Errors.INTERNAL();
  }

  if (outcome.kind === 'not_found') return Errors.NOT_FOUND();
  if (outcome.kind === 'not_configured') return NOT_CONFIGURED();
  if (outcome.kind === 'not_voidable') return err('CONFLICT', 'Document cannot be voided', { reason: 'not_voidable' });
  if (outcome.kind === 'already_voided') return err('CONFLICT', 'Document already voided', { reason: 'already_voided' });

  log.adminAction(ctx.userId, 'create_credit_note', 'einvoice', outcome.id);
  revalidatePath(EINVOICES_PATH);
  return ok(undefined);
}

export async function saveEinvoiceSettingsAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const { ctx, error } = await adminWithinLimit('einvoice_settings');
  if (error) return error;

  const fields = Object.fromEntries(formData);
  const settings = EinvoiceSettingsSchema.safeParse(fields);
  if (!settings.success) return Errors.VALIDATION_ERROR(settings.error.flatten());

  let sii = null;
  if (settings.data.country === 'CL') {
    const parsed = SiiCredentialsSchema.safeParse(fields);
    if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
    const { api_key, environment, emisor_sucursal, ...emisor } = parsed.data;
    sii = {
      apiKey: api_key,
      environment,
      emisorRut: emisor.emisor_rut,
      emisorName: emisor.emisor_name,
      emisorGiro: emisor.emisor_giro,
      emisorActeco: emisor.emisor_acteco,
      emisorAddress: emisor.emisor_address,
      emisorComuna: emisor.emisor_comuna,
      emisorSucursal: emisor_sucursal || null,
    };
  }

  let result;
  try {
    result = await saveEinvoiceSettings(ctx.orgId, settings.data.country, sii);
  } catch (e) {
    log.error('[saveEinvoiceSettingsAction] failed', { code: errorCode(e) });
    return Errors.INTERNAL();
  }
  if (result === 'api_key_required') return err('VALIDATION_ERROR', 'API key required', { reason: 'api_key_required' });

  log.adminAction(ctx.userId, 'update_einvoice_settings', 'organization', ctx.orgId);
  revalidatePath(EINVOICES_PATH);
  return ok(undefined);
}
