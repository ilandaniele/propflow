import { describe, it, expect } from 'vitest';
import type { Session } from 'next-auth';
import { toPublicSession } from '@/lib/auth/public-session';

describe('toPublicSession', () => {
  it('drops the database session token and user id', () => {
    const user = { id: 'u1', email: 'a@b.pe', orgId: 'o1', role: 'admin' } as Session['user'];
    const adapterSession = { sessionToken: 'secret-token', userId: 'u1', expires: '2027-01-01T00:00:00.000Z', user } as unknown as Session;

    const result = toPublicSession(adapterSession);

    expect(result).toEqual({ user, expires: '2027-01-01T00:00:00.000Z' });
    expect(JSON.stringify(result)).not.toContain('secret-token');
  });
});
