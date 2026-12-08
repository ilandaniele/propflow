'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { db } from '@/lib/db';
import { documents } from '@/lib/db/schema';
import { findOwnedEntity } from '@/lib/documents/queries';
import { fileBaseName, storeDocumentFile } from '@/lib/documents/upload';
import { hasPdfSignature } from '@/lib/contracts/pdf-bytes';
import { ArchivePolicySchema, CreatePolicySchema, UpdatePolicySchema, type PolicyInput } from '@/lib/insurance/schemas';
import { insertPolicy, policyBelongsToOrg, setPolicyArchived, updatePolicy } from '@/lib/insurance/queries';

const INSURANCE_PATH = '/dashboard/admin/insurance';

type AdminContext = Awaited<ReturnType<typeof requireAdmin>>;

function revalidateInsurance() {
  revalidatePath(INSURANCE_PATH);
  revalidatePath('/dashboard');
}

function policyValues(data: PolicyInput) {
  return {
    propertyId:          data.property_id,
    insurer:             data.insurer,
    coverageType:        data.coverage_type,
    coverageDescription: data.coverage_description ?? null,
    policyNumber:        data.policy_number,
    startDate:           data.start_date,
    endDate:             data.end_date,
    premiumAmount:       data.premium_amount.toFixed(2),
    currency:            data.currency,
  };
}

async function storePolicyDocument(ctx: AdminContext, data: PolicyInput): Promise<{ id: string | undefined } | ActionResult> {
  if (!data.document) return { id: undefined };
  if (!hasPdfSignature(new Uint8Array(await data.document.arrayBuffer()))) {
    return Errors.VALIDATION_ERROR({ formErrors: ['Only PDF files are accepted'], fieldErrors: {} });
  }
  const stored = await storeDocumentFile({
    orgId:           ctx.orgId,
    userId:          ctx.userId,
    entity:          'property',
    entityId:        data.property_id,
    category:        'insurance',
    expiresOn:       data.end_date,
    visibleToTenant: false,
  }, data.document, fileBaseName(data.document.name));
  if ('error' in stored) return Errors.INTERNAL();
  await db.insert(documents).values(stored.row);
  return { id: stored.row.id };
}

async function adminFor(action: string): Promise<AdminContext | ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, action).success) return Errors.RATE_LIMITED();
  return ctx;
}

const isResult = (value: object): value is ActionResult => 'error' in value;

export async function createInsurancePolicy(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await adminFor('insurance-policy');
  if (isResult(ctx)) return ctx;

  const parsed = CreatePolicySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  if (!(await findOwnedEntity(ctx.orgId, 'property', parsed.data.property_id))) return Errors.NOT_FOUND();

  const document = await storePolicyDocument(ctx, parsed.data);
  if (isResult(document)) return document;

  const id = await insertPolicy({ orgId: ctx.orgId, ...policyValues(parsed.data), documentId: document.id ?? null });

  log.adminAction(ctx.userId, 'create_insurance_policy', 'insurance_policy', id);
  revalidateInsurance();
  return ok(undefined);
}

export async function updateInsurancePolicy(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await adminFor('insurance-policy');
  if (isResult(ctx)) return ctx;

  const parsed = UpdatePolicySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const [propertyOwned, policyOwned] = await Promise.all([
    findOwnedEntity(ctx.orgId, 'property', parsed.data.property_id),
    policyBelongsToOrg(ctx.orgId, parsed.data.id),
  ]);
  if (!propertyOwned || !policyOwned) return Errors.NOT_FOUND();

  const document = await storePolicyDocument(ctx, parsed.data);
  if (isResult(document)) return document;

  const values = { ...policyValues(parsed.data), ...(document.id ? { documentId: document.id } : {}) };
  if (!(await updatePolicy(ctx.orgId, parsed.data.id, values))) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, 'update_insurance_policy', 'insurance_policy', parsed.data.id);
  revalidateInsurance();
  return ok(undefined);
}

export async function setInsurancePolicyArchived(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await adminFor('insurance-policy');
  if (isResult(ctx)) return ctx;

  const parsed = ArchivePolicySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  if (!(await setPolicyArchived(ctx.orgId, parsed.data.id, parsed.data.archived))) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, parsed.data.archived ? 'archive_insurance_policy' : 'restore_insurance_policy', 'insurance_policy', parsed.data.id);
  revalidateInsurance();
  return ok(undefined);
}
