'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { Errors, err, ok, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import {
  CreditNoteSchema, EinvoiceSettingsSchema, EmitEinvoiceSchema, RetryEinvoiceSchema, SiiCredentialsSchema,
} from '@/lib/schemas/einvoice';
import { createCreditNote, emitEinvoice, retryEinvoice, type CreditNoteOutcome, type EmitOutcome, type RetryOutcome } from '@/lib/einvoice/emit';
import { removeEinvoiceCredentials, saveEinvoiceSettings } from '@/lib/einvoice/settings';

const EINVOICES_PATH = '/dashboard/einvoices';
const NOT_CONFIGURED = () => err('CONFLICT', 'SII credentials not configured', { reason: 'not_configured' });
const conflict = (message: string, reason: string) => err('CONFLICT', message, { reason });

async function adminWithinLimit(key: string) {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return { error: Errors.UNAUTHORIZED() }; }
  if (!mutationRateLimit(ctx.userId, key).success) return { error: Errors.RATE_LIMITED() };
  return { ctx };
}

// Only the error name is logged: messages can carry provider or request data.
const errorCode = (e: unknown) => (e instanceof Error ? e.name : 'unknown');

type Outcome = EmitOutcome | CreditNoteOutcome | RetryOutcome;

/** Maps every way an outcome can fail to an action error, or null when the provider took the document. */
function outcomeError(outcome: Outcome): ActionResult | null {
  switch (outcome.kind) {
    case 'not_found': return Errors.NOT_FOUND();
    case 'not_configured': return NOT_CONFIGURED();
    case 'already_emitted': return Errors.CONFLICT('Charge already has an electronic document');
    case 'invalid_customer': return err('VALIDATION_ERROR', 'Invalid customer document', { reason: outcome.reason });
    case 'not_voidable': return conflict('Document cannot be voided', 'not_voidable');
    case 'already_voided': return conflict('Document already voided', 'already_voided');
    case 'in_progress': return conflict('Document is being processed', 'in_progress');
    case 'not_retryable': return conflict('Document cannot be retried', 'not_retryable');
    case 'auth_failed': return conflict('Provider rejected the credentials', 'auth_failed');
    case 'ok':
      if (outcome.status !== 'rejected' && outcome.status !== 'error') return null;
      return err('PROVIDER_ERROR', 'Provider did not accept the document', {
        reason: outcome.status === 'rejected' ? 'provider_rejected' : 'provider_error',
        message: outcome.error,
      });
  }
}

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

  if (outcome.kind === 'ok') {
    log.adminAction(ctx.userId, 'emit_einvoice', 'einvoice', outcome.id);
    revalidatePath(EINVOICES_PATH);
  }
  return outcomeError(outcome) ?? ok(undefined);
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

  if (outcome.kind === 'ok') {
    log.adminAction(ctx.userId, 'create_credit_note', 'einvoice', outcome.id);
    revalidatePath(EINVOICES_PATH);
  }
  return outcomeError(outcome) ?? ok(undefined);
}

export async function retryEinvoiceAction(
  _prev: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const { ctx, error } = await adminWithinLimit('einvoice_retry');
  if (error) return error;

  const parsed = RetryEinvoiceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  let outcome;
  try {
    outcome = await retryEinvoice(ctx.orgId, parsed.data.einvoice_id);
  } catch (e) {
    log.error('[retryEinvoiceAction] failed', { code: errorCode(e) });
    return Errors.INTERNAL();
  }

  if (outcome.kind === 'ok') {
    log.adminAction(ctx.userId, 'retry_einvoice', 'einvoice', outcome.id);
    revalidatePath(EINVOICES_PATH);
  }
  return outcomeError(outcome) ?? ok(undefined);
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
    const { api_key, environment, tax_treatment, emisor_sucursal, ...emisor } = parsed.data;
    sii = {
      apiKey: api_key,
      environment,
      taxTreatment: tax_treatment,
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

export async function removeEinvoiceCredentialsAction(
  _prev: ActionResult | null,
  _formData: FormData,
): Promise<ActionResult> {
  const { ctx, error } = await adminWithinLimit('einvoice_settings');
  if (error) return error;

  try {
    await removeEinvoiceCredentials(ctx.orgId);
  } catch (e) {
    log.error('[removeEinvoiceCredentialsAction] failed', { code: errorCode(e) });
    return Errors.INTERNAL();
  }

  log.adminAction(ctx.userId, 'remove_einvoice_credentials', 'organization', ctx.orgId);
  revalidatePath(EINVOICES_PATH);
  return ok(undefined);
}
