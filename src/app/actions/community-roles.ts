'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin } from '@/lib/auth/guards';
import { Errors, err, ok } from '@/lib/errors';
import type { ActionResult } from '@/lib/errors';
import { mutationRateLimit } from '@/lib/ratelimit';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { grantCommitteeRole, revokeCommitteeRole } from '@/lib/community-roles/queries';
import { CommitteeRoleSchema } from '@/lib/community-roles/schemas';

export async function grantCommittee(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'grant-committee').success) return Errors.RATE_LIMITED();

  const parsed = CommitteeRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const { tenant_id: tenantId, property_id: propertyId } = parsed.data;

  const granted = await grantCommitteeRole({ orgId: ctx.orgId, tenantId, propertyId, createdBy: ctx.userId });
  if (granted === 'not_found') return Errors.NOT_FOUND();
  if (granted === 'not_resident') return err('NOT_RESIDENT', 'The tenant needs an active contract in this property to join its committee');
  if (!granted.created) return ok(undefined);

  log.adminAction(ctx.userId, 'grant_committee_role', 'tenant', tenantId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'committee_role_granted', resourceType: 'tenant', resourceId: tenantId, summary: granted.tenantName });
  revalidatePath(`/dashboard/tenants/${tenantId}`);
  return ok(undefined);
}

export async function revokeCommittee(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  let ctx;
  try { ctx = await requireAdmin(); } catch { return Errors.UNAUTHORIZED(); }
  if (!mutationRateLimit(ctx.userId, 'revoke-committee').success) return Errors.RATE_LIMITED();

  const parsed = CommitteeRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());
  const { tenant_id: tenantId, property_id: propertyId } = parsed.data;

  if (!(await revokeCommitteeRole(ctx.orgId, tenantId, propertyId))) return Errors.NOT_FOUND();

  log.adminAction(ctx.userId, 'revoke_committee_role', 'tenant', tenantId);
  await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'committee_role_revoked', resourceType: 'tenant', resourceId: tenantId });
  revalidatePath(`/dashboard/tenants/${tenantId}`);
  return ok(undefined);
}
