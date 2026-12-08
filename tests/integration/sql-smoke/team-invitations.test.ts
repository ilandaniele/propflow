/** Real-SQL smoke test for PF-MEJ-26: team invitations, invite sign-up, deactivation and the last-owner guard. */

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { sha256 } from '@/lib/crypto/hash';
import { createSmokeDb, seedOrg, seedProfile, type SmokeDb } from './setup';

type Ctx = { userId: string; orgId: string; role: string; staffRole: string | null; profile: { id: string } };
const auth = vi.hoisted(() => ({ ctx: null as Ctx | null, failure: null as string | null }));

vi.mock('@/lib/auth/guards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/guards')>()),
  requireAdmin: vi.fn(async () => {
    if (auth.failure) throw new Error(auth.failure);
    return auth.ctx;
  }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ createUserSession: vi.fn(async () => undefined) }));
vi.mock('@/lib/notifications/email', () => ({ sendEmail: vi.fn(async () => ({ ok: true })) }));
vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn(() => ({ success: true })),
  checkRateLimit: vi.fn(() => ({ success: true })),
  clientIpFromHeaders: vi.fn(() => '127.0.0.1'),
}));

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

beforeEach(() => {
  auth.failure = null;
});

const uniqueEmail = (label: string) => `${label}-${crypto.randomUUID()}@example.com`;

function form(fields: Record<string, string>) {
  const f = new FormData();
  for (const [key, value] of Object.entries(fields)) f.set(key, value);
  return f;
}

async function seedUserWithProfile(orgId: string, label: string) {
  const email = uniqueEmail(label);
  const [user] = await db.insert(schema.users).values({ id: crypto.randomUUID(), email, name: label }).returning();
  const profile = await seedProfile(db, orgId, { id: user.id, userId: user.id, email });
  return { user, profile };
}

async function seedTeam() {
  const org = await seedOrg(db);
  const owner = await seedUserWithProfile(org.id, 'owner');
  auth.ctx = { userId: owner.user.id, orgId: org.id, role: 'admin', staffRole: null, profile: { id: owner.profile.id } };
  return { org, owner };
}

const tokenOf = (inviteUrl: string) => new URL(inviteUrl).searchParams.get('token') ?? '';

async function invite(email: string, role: string) {
  const { inviteTeamMemberAction } = await import('@/app/actions/team');
  const res = await inviteTeamMemberAction(null, form({ email, role }));
  if (!res.data) throw new Error(`invite failed: ${JSON.stringify(res.error)}`);
  return { ...res.data, token: tokenOf(res.data.inviteUrl) };
}

const roleOf = async (profileId: string) =>
  (await db.select().from(schema.staffRoles).where(eq(schema.staffRoles.profileId, profileId)))[0]?.role ?? null;

describe('inviteTeamMemberAction', () => {
  it('stores only the token hash and lists the pending invitation', async () => {
    const { org } = await seedTeam();
    const email = uniqueEmail('new');
    const { token, emailSent } = await invite(email.toUpperCase(), 'finance');
    const { listPendingInvitations } = await import('@/lib/team/invitations');

    expect(emailSent).toBe(false);
    expect(token.length).toBeGreaterThanOrEqual(20);
    const [row] = await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.email, email));
    expect(row).toMatchObject({ orgId: org.id, role: 'finance', status: 'pending', tokenHash: sha256(token) });
    expect((await listPendingInvitations(org.id)).map((i) => i.email)).toContain(email);
  });

  it('revokes the previous pending invitation when the same email is invited again', async () => {
    await seedTeam();
    const email = uniqueEmail('again');
    const first = await invite(email, 'viewer');
    await invite(email, 'operations');
    const { findInvitationByToken } = await import('@/lib/team/invitations');
    expect(await findInvitationByToken(first.token)).toBeNull();
  });

  it('refuses an email that already belongs to the team', async () => {
    const { owner } = await seedTeam();
    const { inviteTeamMemberAction } = await import('@/app/actions/team');
    const res = await inviteTeamMemberAction(null, form({ email: owner.user.email!, role: 'viewer' }));
    expect(res).toMatchObject({ error: { code: 'CONFLICT' } });
  });

  it('rejects bad input, unauthenticated and restricted callers', async () => {
    await seedTeam();
    const { inviteTeamMemberAction } = await import('@/app/actions/team');
    expect(await inviteTeamMemberAction(null, form({ email: 'nope', role: 'viewer' }))).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(await inviteTeamMemberAction(null, form({ email: uniqueEmail('x'), role: 'root' }))).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });

    auth.failure = 'UNAUTHORIZED';
    expect(await inviteTeamMemberAction(null, form({ email: uniqueEmail('x'), role: 'viewer' }))).toMatchObject({ error: { code: 'UNAUTHORIZED' } });
    auth.failure = 'FORBIDDEN';
    expect(await inviteTeamMemberAction(null, form({ email: uniqueEmail('x'), role: 'viewer' }))).toMatchObject({ error: { code: 'FORBIDDEN' } });
  });
});

describe('revokeTeamInvitationAction', () => {
  it('revokes an own-org invitation and returns NOT_FOUND across orgs', async () => {
    await seedTeam();
    const { token } = await invite(uniqueEmail('rev'), 'viewer');
    const [row] = await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.tokenHash, sha256(token)));
    const { revokeTeamInvitationAction } = await import('@/app/actions/team');

    await seedTeam();
    expect(await revokeTeamInvitationAction(null, form({ invitation_id: row.id }))).toMatchObject({ error: { code: 'NOT_FOUND' } });

    auth.ctx = { ...auth.ctx!, orgId: row.orgId };
    expect(await revokeTeamInvitationAction(null, form({ invitation_id: row.id }))).not.toHaveProperty('error');
    const [after] = await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.id, row.id));
    expect(after.status).toBe('revoked');
  });
});

describe('registerWithTeamInviteAction', () => {
  it('creates the user, joins the org with the invited role and burns the token', async () => {
    const { org } = await seedTeam();
    const email = uniqueEmail('joiner');
    const { token } = await invite(email, 'operations');
    const { registerWithTeamInviteAction } = await import('@/app/actions/team-invite');

    expect(await registerWithTeamInviteAction(null, form({ token, name: 'Joiner', password: 'correct-horse-1' }))).toBeUndefined();

    const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email));
    expect(user.passwordHash).toBeTruthy();
    const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, user.id));
    expect(profile).toMatchObject({ orgId: org.id, role: 'admin', email });
    expect(await roleOf(profile.id)).toBe('operations');

    const again = await registerWithTeamInviteAction(null, form({ token, name: 'Joiner', password: 'correct-horse-1' }));
    expect(again).toMatchObject({ error: { code: 'INVALID_TOKEN' } });
  });

  it('refuses an email that already has an account and an expired token', async () => {
    const { org } = await seedTeam();
    const outsider = await seedUserWithProfile((await seedOrg(db)).id, 'taken');
    const { token } = await invite(outsider.user.email!, 'viewer');
    const { registerWithTeamInviteAction } = await import('@/app/actions/team-invite');
    expect(await registerWithTeamInviteAction(null, form({ token, name: 'Taken', password: 'correct-horse-1' })))
      .toMatchObject({ error: { code: 'EMAIL_TAKEN' } });

    const expired = await invite(uniqueEmail('late'), 'viewer');
    await db.update(schema.teamInvitations).set({ expiresAt: new Date(Date.now() - 1000) })
      .where(and(eq(schema.teamInvitations.orgId, org.id), eq(schema.teamInvitations.tokenHash, sha256(expired.token))));
    expect(await registerWithTeamInviteAction(null, form({ token: expired.token, name: 'Late', password: 'correct-horse-1' })))
      .toMatchObject({ error: { code: 'INVALID_TOKEN' } });
  });
});

describe('acceptLatestInvitationForEmail (Google sign-up)', () => {
  it('joins the invited org as full admin, and is a no-op without an invitation', async () => {
    const { org } = await seedTeam();
    const email = uniqueEmail('google');
    await invite(email, 'admin');
    const [user] = await db.insert(schema.users).values({ id: crypto.randomUUID(), email }).returning();
    const { acceptLatestInvitationForEmail } = await import('@/lib/team/invitations');

    expect(await acceptLatestInvitationForEmail({ id: user.id, email, name: null })).toBe(true);
    const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, user.id));
    expect(profile.orgId).toBe(org.id);
    expect(await roleOf(profile.id)).toBeNull();

    expect(await acceptLatestInvitationForEmail({ id: crypto.randomUUID(), email: uniqueEmail('none'), name: null })).toBe(false);
  });
});

describe('setMemberActiveAction', () => {
  it('deactivates without deleting history, kills sessions and blocks the profile lookup', async () => {
    const { org } = await seedTeam();
    const member = await seedUserWithProfile(org.id, 'member');
    await db.insert(schema.sessions).values({ sessionToken: crypto.randomUUID(), userId: member.user.id, expires: new Date(Date.now() + 86_400_000) });
    const { setMemberActiveAction } = await import('@/app/actions/team');
    const { getProfileFast } = await import('@/lib/auth/guards');
    const { authConfig } = await import('@/lib/auth/config');

    expect(await setMemberActiveAction(null, form({ profile_id: member.profile.id, active: 'false' }))).not.toHaveProperty('error');

    const [profile] = await db.select().from(schema.profiles).where(eq(schema.profiles.id, member.profile.id));
    expect(profile.deactivatedAt).toBeInstanceOf(Date);
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, member.user.id))).toHaveLength(0);
    expect(await getProfileFast(member.user.id)).toBeNull();
    const session = await authConfig.callbacks!.session!({
      session: { user: { id: member.user.id }, expires: new Date().toISOString() },
      user: { id: member.user.id },
    } as never);
    expect(session).toBeNull();

    expect(await setMemberActiveAction(null, form({ profile_id: member.profile.id, active: 'true' }))).not.toHaveProperty('error');
    expect(await getProfileFast(member.user.id)).not.toBeNull();
  });

  it('refuses self, other orgs and bad input', async () => {
    const { owner } = await seedTeam();
    const stranger = await seedUserWithProfile((await seedOrg(db)).id, 'stranger');
    const { setMemberActiveAction } = await import('@/app/actions/team');

    expect(await setMemberActiveAction(null, form({ profile_id: owner.profile.id, active: 'false' }))).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(await setMemberActiveAction(null, form({ profile_id: stranger.profile.id, active: 'false' }))).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(await setMemberActiveAction(null, form({ profile_id: stranger.profile.id, active: 'maybe' }))).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    const [after] = await db.select().from(schema.profiles).where(eq(schema.profiles.id, stranger.profile.id));
    expect(after.deactivatedAt).toBeNull();
  });
});

describe('last-owner guard', () => {
  it('never leaves the org without an active full admin', async () => {
    const { org, owner } = await seedTeam();
    const staff = await seedUserWithProfile(org.id, 'staff');
    await db.insert(schema.staffRoles).values({ orgId: org.id, profileId: staff.profile.id, role: 'finance' });
    auth.ctx = { userId: staff.user.id, orgId: org.id, role: 'admin', staffRole: null, profile: { id: staff.profile.id } };
    const { setMemberActiveAction, setStaffRoleAction } = await import('@/app/actions/team');

    expect(await setMemberActiveAction(null, form({ profile_id: owner.profile.id, active: 'false' }))).toMatchObject({ error: { code: 'CONFLICT' } });
    expect(await setStaffRoleAction(null, form({ profile_id: owner.profile.id, role: 'viewer' }))).toMatchObject({ error: { code: 'CONFLICT' } });
    expect(await roleOf(owner.profile.id)).toBeNull();

    const coOwner = await seedUserWithProfile(org.id, 'co-owner');
    expect(coOwner.profile.id).toBeTruthy();
    expect(await setStaffRoleAction(null, form({ profile_id: owner.profile.id, role: 'viewer' }))).not.toHaveProperty('error');
    expect(await roleOf(owner.profile.id)).toBe('viewer');
  });
});
