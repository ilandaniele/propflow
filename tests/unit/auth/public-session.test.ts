import { describe, it, expect } from 'vitest';
import type { Session } from 'next-auth';
import { toPublicSession } from '@/lib/auth/public-session';

const publicUser = { id: 'u1', orgId: 'o1', role: 'admin', email: 'a@b.pe', name: 'Ana', image: null } as Session['user'];

describe('toPublicSession', () => {
  it('drops the database session token and user id', () => {
    const adapterSession = { sessionToken: 'secret-token', userId: 'u1', expires: '2027-01-01T00:00:00.000Z', user: publicUser } as unknown as Session;

    const result = toPublicSession(adapterSession);

    expect(result).toEqual({ user: publicUser, expires: '2027-01-01T00:00:00.000Z' });
    expect(JSON.stringify(result)).not.toContain('secret-token');
  });

  it('keeps only whitelisted user fields, never the password hash', () => {
    const user = { ...publicUser, passwordHash: 'hash-value', emailVerified: null } as unknown as Session['user'];

    const result = toPublicSession({ user, expires: '2027-01-01T00:00:00.000Z' });

    expect(Object.keys(result.user).sort()).toEqual(['email', 'id', 'image', 'name', 'orgId', 'role']);
    expect(JSON.stringify(result)).not.toContain('hash-value');
  });
});
