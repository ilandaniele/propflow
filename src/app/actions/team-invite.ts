'use server';

import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { Errors, err, type ActionResult } from '@/lib/errors';
import { log } from '@/lib/log';
import { checkRateLimit, clientIpFromHeaders } from '@/lib/ratelimit';
import { hashPassword } from '@/lib/auth/password';
import { createUserSession } from '@/lib/auth/session';
import { RegisterWithTeamInviteSchema } from '@/lib/schemas/team';
import { findInvitationByToken, joinOrgStatements } from '@/lib/team/invitations';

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

  try {
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(parsed.data.password);
    await db.batch([
      db.insert(users).values({ id: userId, email: invitation.email, name: parsed.data.name, passwordHash }),
      ...joinOrgStatements(invitation, { id: userId, email: invitation.email, name: parsed.data.name }),
    ]);
    await createUserSession(userId);
  } catch (e) {
    log.error('[team-invite] registration failed', { code: e instanceof Error ? e.message : 'unknown' });
    return Errors.INTERNAL();
  }

  log.authSuccess('', invitation.email);
  redirect('/auth/callback');
}
