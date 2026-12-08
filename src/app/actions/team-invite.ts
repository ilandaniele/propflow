'use server';

import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { Errors, err, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { checkRateLimit, clientIpFromHeaders } from '@/lib/ratelimit';
import { hashPassword } from '@/lib/auth/password';
import { createUserSession } from '@/lib/auth/session';
import { shouldUseSecureAuthCookies } from '@/lib/auth/secure-cookies';
import { InviteTokenSchema, RegisterWithTeamInviteSchema } from '@/lib/schemas/team';
import { findInvitationByToken, joinOrgFromInvitation } from '@/lib/team/invitations';
import { TEAM_INVITE_COOKIE, TEAM_INVITE_COOKIE_MAX_AGE_S } from '@/lib/team/invite-cookie';

/**
 * Public: creates a password account for an invited team member. The email comes
 * from the invitation (never from the form), so the token is the proof of invite.
 */
export async function registerWithTeamInviteAction(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  const ip = clientIpFromHeaders(await headers());
  if (!checkRateLimit(`team-invite-register:${ip}`, 5, 10_000).success) return Errors.RATE_LIMITED();

  const parsed = RegisterWithTeamInviteSchema.safeParse({
    token: formData.get('token'),
    name: formData.get('name'),
    password: formData.get('password'),
  });
  if (!parsed.success) return Errors.VALIDATION_ERROR(parsed.error.flatten());

  const invitation = await findInvitationByToken(parsed.data.token);
  if (!invitation) return err('INVALID_TOKEN', 'Invitation not found or expired');

  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, invitation.email)).limit(1);
  if (existing[0]) return err('EMAIL_TAKEN', 'An account with this email already exists');

  const userId = crypto.randomUUID();
  try {
    const passwordHash = await hashPassword(parsed.data.password);
    const joined = await joinOrgFromInvitation(invitation, { id: userId, email: invitation.email, name: parsed.data.name }, passwordHash);
    if (!joined) return err('INVALID_TOKEN', 'Invitation not found or expired');
    await createUserSession(userId);
  } catch (e) {
    log.error('[team-invite] registration failed', { code: e instanceof Error ? e.message : 'unknown' });
    return Errors.INTERNAL();
  }

  log.authSuccess(userId, invitation.email);
  redirect('/auth/callback');
}

/**
 * Public: before Google sign-in, proves the invite token and parks it in a short-lived httpOnly cookie.
 * The createUser hook reads it back; without it a Google sign-up is never auto-joined to an org.
 */
export async function startGoogleInviteAction(token: string): Promise<ActionResult> {
  const ip = clientIpFromHeaders(await headers());
  if (!checkRateLimit(`team-invite-google:${ip}`, 5, 10_000).success) return Errors.RATE_LIMITED();

  const parsed = InviteTokenSchema.safeParse(token);
  if (!parsed.success || !(await findInvitationByToken(parsed.data))) return err('INVALID_TOKEN', 'Invitation not found or expired');

  (await cookies()).set(TEAM_INVITE_COOKIE, parsed.data, {
    httpOnly: true,
    secure: shouldUseSecureAuthCookies(),
    sameSite: 'lax',
    path: '/',
    maxAge: TEAM_INVITE_COOKIE_MAX_AGE_S,
  });
  return {};
}
