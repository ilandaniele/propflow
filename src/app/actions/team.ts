'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, type AuthContext } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { Errors, ok, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { recordActivity } from '@/lib/activity/record';
import { InvitationIdSchema, InviteTeamMemberSchema, ProfileIdSchema, SetStaffRoleSchema } from '@/lib/schemas/team';
import { deactivateMember, reactivateMember, setStaffRole, type TeamChangeResult } from '@/lib/team/queries';
import { createTeamInvitation, isOrgMemberByEmail, revokeTeamInvitation } from '@/lib/team/invitations';
import { sendTeamInviteEmail, teamInviteUrl } from '@/lib/team/invite-email';

const TEAM_PATH = '/dashboard/admin/team';

async function requireTeamManager(rateKey: string): Promise<AuthContext | ActionResult<never>> {
  let ctx;
  try {
    ctx = await requireAdmin();
  } catch (e) {
    return e instanceof Error && e.message === 'FORBIDDEN' ? Errors.FORBIDDEN() : Errors.UNAUTHORIZED();
  }
  if (!mutationRateLimit(ctx.userId, rateKey).success) return Errors.RATE_LIMITED();
  return ctx;
}

function isFailure(value: AuthContext | ActionResult<never>): value is ActionResult<never> {
  return 'error' in value;
}

function toActionResult(result: TeamChangeResult): ActionResult {
  if (result === 'not_found') return Errors.NOT_FOUND();
  if (result === 'last_owner') return Errors.CONFLICT('LAST_OWNER');
  revalidatePath(TEAM_PATH);
  return ok(undefined);
}

export async function setStaffRoleAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await requireTeamManager('set_staff_role');
  if (isFailure(ctx)) return ctx;

  const parsed = SetStaffRoleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const { profile_id, role } = parsed.data;
  if (profile_id === ctx.profile.id) return Errors.FORBIDDEN();

  const result = await setStaffRole(ctx.orgId, profile_id, role === 'admin' ? null : role, ctx.profile.id);
  if (result === 'ok') {
    log.adminAction(ctx.userId, 'set_staff_role', 'profile', profile_id);
    await recordActivity({ orgId: ctx.orgId, actorId: ctx.userId, action: 'staff_role_changed', resourceType: 'profile', resourceId: profile_id, summary: role });
  }
  return toActionResult(result);
}

export async function setMemberActiveAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await requireTeamManager('set_member_active');
  if (isFailure(ctx)) return ctx;

  const parsed = ProfileIdSchema.safeParse({ profile_id: formData.get('profile_id') });
  const active = formData.get('active');
  if (!parsed.success || (active !== 'true' && active !== 'false')) return Errors.VALIDATION_ERROR(parsed.error?.flatten());

  const { profile_id } = parsed.data;
  if (profile_id === ctx.profile.id) return Errors.FORBIDDEN();

  const result = active === 'true'
    ? await reactivateMember(ctx.orgId, profile_id)
    : await deactivateMember(ctx.orgId, profile_id);
  if (result === 'ok') log.adminAction(ctx.userId, active === 'true' ? 'reactivate_member' : 'deactivate_member', 'profile', profile_id);
  return toActionResult(result);
}

export async function inviteTeamMemberAction(
  _prev: ActionResult<{ inviteUrl: string; emailSent: boolean }> | null,
  formData: FormData,
): Promise<ActionResult<{ inviteUrl: string; emailSent: boolean }>> {
  const ctx = await requireTeamManager('invite_team_member');
  if (isFailure(ctx)) return ctx;

  const parsed = InviteTeamMemberSchema.safeParse({ email: formData.get('email'), role: formData.get('role') });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const { email, role } = parsed.data;
  if (await isOrgMemberByEmail(ctx.orgId, email)) return Errors.CONFLICT('ALREADY_MEMBER');

  const { rawToken, expiresAt } = await createTeamInvitation({ orgId: ctx.orgId, email, role, invitedBy: ctx.profile.id });
  const inviteUrl = teamInviteUrl(rawToken);
  const emailSent = await sendTeamInviteEmail({ to: email, orgId: ctx.orgId, inviteUrl, expiresAt });

  log.adminAction(ctx.userId, 'invite_team_member', 'team_invitation', role);
  revalidatePath(TEAM_PATH);
  return ok({ inviteUrl, emailSent });
}

export async function revokeTeamInvitationAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ctx = await requireTeamManager('revoke_team_invitation');
  if (isFailure(ctx)) return ctx;

  const parsed = InvitationIdSchema.safeParse({ invitation_id: formData.get('invitation_id') });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  if (!(await revokeTeamInvitation(ctx.orgId, parsed.data.invitation_id))) return Errors.NOT_FOUND();
  log.adminAction(ctx.userId, 'revoke_team_invitation', 'team_invitation', parsed.data.invitation_id);
  revalidatePath(TEAM_PATH);
  return ok(undefined);
}
