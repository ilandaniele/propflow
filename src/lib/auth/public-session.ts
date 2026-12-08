import type { Session } from 'next-auth';

/** The session shape sent to the client: never the adapter's sessionToken or userId. */
export function toPublicSession(session: Session): Session {
  return { user: session.user, expires: session.expires };
}
