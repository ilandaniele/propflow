import type { Session } from 'next-auth';

/** The session shape sent to the client: only whitelisted user fields, never adapter rows (sessionToken, userId, passwordHash). */
export function toPublicSession(session: Session): Session {
  const { id, orgId, role, email, name, image } = session.user;
  return { user: { id, orgId, role, email, name, image }, expires: session.expires };
}
