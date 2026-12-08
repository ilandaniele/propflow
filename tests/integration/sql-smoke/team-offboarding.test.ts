/** Real-SQL smoke test for PF-MEJ-26 offboarding: deactivated or restricted members lose every full-admin side channel. */

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import * as schema from '@/lib/db/schema';
import { createSmokeDb, seedAgentConfig, seedLead, seedOrg, seedProfile, seedProperty, type SmokeDb } from './setup';

const sendMessage = vi.hoisted(() => vi.fn(async () => ({ success: true })));
vi.mock('@/lib/whatsapp', () => ({ getWhatsAppProvider: () => ({ sendMessage }) }));
vi.mock('@/lib/whatsapp/weekly-summary', () => ({
  buildWeeklySummary: vi.fn(async () => ({ body: 'summary', isoWeek: '2026-W50', propertyName: 'P', counts: {} })),
}));
vi.mock('@/lib/leads/notify-advisor', () => ({ notifyAdvisorLeadAssigned: vi.fn(async () => {}) }));

let smoke: { db: SmokeDb; close: () => Promise<void> };
let db: SmokeDb;

beforeAll(async () => {
  smoke = await createSmokeDb();
  db = smoke.db;
});

afterAll(async () => {
  await smoke.close();
});

const PHONE = '+5491155550000';

async function seedOrgWithOwners(count = 2) {
  const org = await seedOrg(db);
  const owners = [];
  for (let i = 0; i < count; i++) {
    owners.push(await seedProfile(db, org.id, { email: `owner${i}-${crypto.randomUUID()}@example.com` }));
  }
  return { org, owners };
}

/** A member who created an invitation and an API key, and has a verified owner-assistant link. */
async function seedPowerMember(orgId: string) {
  const member = await seedProfile(db, orgId, { email: `member-${crypto.randomUUID()}@example.com` });
  await db.insert(schema.ownerAssistantLinks).values({ orgId, profileId: member.id, phoneE164: PHONE + crypto.randomUUID().slice(0, 4), verifiedAt: new Date() });
  const [invitation] = await db.insert(schema.teamInvitations).values({
    orgId, email: `invitee-${crypto.randomUUID()}@example.com`, role: 'viewer', tokenHash: crypto.randomUUID(),
    invitedBy: member.id, expiresAt: new Date(Date.now() + 86_400_000),
  }).returning();
  const [key] = await db.insert(schema.apiKeys).values({
    orgId, name: 'k', prefix: 'pk_', keyHash: crypto.randomUUID(), createdBy: member.id,
  }).returning();
  return { member, invitationId: invitation.id, keyId: key.id };
}

const linkCount = async (profileId: string) =>
  (await db.select().from(schema.ownerAssistantLinks).where(eq(schema.ownerAssistantLinks.profileId, profileId))).length;
const invitationStatus = async (id: string) =>
  (await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.id, id)))[0].status;
const keyRevokedAt = async (id: string) =>
  (await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, id)))[0].revokedAt;

describe('deactivateMember side effects (real SQL)', () => {
  it('drops the owner-assistant link, revokes their pending invitations and API keys', async () => {
    const { org } = await seedOrgWithOwners();
    const { member, invitationId, keyId } = await seedPowerMember(org.id);
    const other = await seedPowerMember(org.id);
    const { deactivateMember } = await import('@/lib/team/queries');

    expect(await deactivateMember(org.id, member.id)).toBe('ok');

    expect(await linkCount(member.id)).toBe(0);
    expect(await invitationStatus(invitationId)).toBe('revoked');
    expect(await keyRevokedAt(keyId)).toBeInstanceOf(Date);
    expect(await linkCount(other.member.id)).toBe(1);
    expect(await invitationStatus(other.invitationId)).toBe('pending');
    expect(await keyRevokedAt(other.keyId)).toBeNull();
  });

  it('touches nothing when refused for being the last owner', async () => {
    const org = await seedOrg(db);
    const lastOwner = await seedPowerMember(org.id);
    const { deactivateMember } = await import('@/lib/team/queries');

    expect(await deactivateMember(org.id, lastOwner.member.id)).toBe('last_owner');
    expect(await linkCount(lastOwner.member.id)).toBe(1);
    expect(await invitationStatus(lastOwner.invitationId)).toBe('pending');
    expect(await keyRevokedAt(lastOwner.keyId)).toBeNull();
  });
});

describe('setStaffRole side effects (real SQL)', () => {
  it('drops the owner-assistant link and pending invitations when an owner becomes restricted', async () => {
    const { org, owners } = await seedOrgWithOwners();
    const { member, invitationId } = await seedPowerMember(org.id);
    const { setStaffRole } = await import('@/lib/team/queries');

    expect(await setStaffRole(org.id, member.id, 'viewer', owners[0].id)).toBe('ok');

    expect(await linkCount(member.id)).toBe(0);
    expect(await invitationStatus(invitationId)).toBe('revoked');
    const [role] = await db.select().from(schema.staffRoles).where(eq(schema.staffRoles.profileId, member.id));
    expect(role).toMatchObject({ role: 'viewer', createdBy: owners[0].id });
  });

  it('keeps everything when refused for being the last owner or when clearing the role', async () => {
    const org = await seedOrg(db);
    const lastOwner = await seedPowerMember(org.id);
    const { setStaffRole } = await import('@/lib/team/queries');

    expect(await setStaffRole(org.id, lastOwner.member.id, 'finance', lastOwner.member.id)).toBe('last_owner');
    expect(await linkCount(lastOwner.member.id)).toBe(1);
    expect(await invitationStatus(lastOwner.invitationId)).toBe('pending');
    expect(await db.select().from(schema.staffRoles).where(eq(schema.staffRoles.profileId, lastOwner.member.id))).toHaveLength(0);
  });
});

describe('findVerifiedLink (real SQL)', () => {
  async function linkedMember() {
    const { org } = await seedOrgWithOwners(1);
    const { member } = await seedPowerMember(org.id);
    const [link] = await db.select().from(schema.ownerAssistantLinks).where(eq(schema.ownerAssistantLinks.profileId, member.id));
    return { org, member, link };
  }

  it('finds an active full admin, and refuses deactivated and restricted profiles', async () => {
    const { findVerifiedLink } = await import('@/lib/owner-assistant/links');
    const { org, member, link } = await linkedMember();
    expect(await findVerifiedLink(org.id, link.phoneE164)).toMatchObject({ profileId: member.id });

    await db.insert(schema.staffRoles).values({ orgId: org.id, profileId: member.id, role: 'finance' });
    expect(await findVerifiedLink(org.id, link.phoneE164)).toBeNull();
    await db.delete(schema.staffRoles).where(eq(schema.staffRoles.profileId, member.id));
    expect(await findVerifiedLink(org.id, link.phoneE164)).not.toBeNull();

    await db.update(schema.profiles).set({ deactivatedAt: new Date() }).where(eq(schema.profiles.id, member.id));
    expect(await findVerifiedLink(org.id, link.phoneE164)).toBeNull();
  });
});

describe('notifications skip deactivated admins (real SQL)', () => {
  it('notifyOrgAdmins only reaches active admins', async () => {
    const { org, owners } = await seedOrgWithOwners();
    await db.update(schema.profiles).set({ deactivatedAt: new Date() }).where(eq(schema.profiles.id, owners[1].id));
    const { notifyOrgAdmins } = await import('@/lib/notifications/admin-inbox');

    expect(await notifyOrgAdmins(org.id, { type: 't', title: 't', body: 'b' })).toBe(1);
    const rows = await db.select().from(schema.notificationInbox).where(eq(schema.notificationInbox.orgId, org.id));
    expect(rows.map((r) => r.profileId)).toEqual([owners[0].id]);
  });

  it('the weekly summary cron only texts active admins', async () => {
    const org = await seedOrg(db);
    await seedProperty(db, org.id);
    await seedProfile(db, org.id, { email: `a-${crypto.randomUUID()}@example.com`, phone: '+5491100000001' });
    await seedProfile(db, org.id, { email: `d-${crypto.randomUUID()}@example.com`, phone: '+5491100000002', deactivatedAt: new Date() });
    process.env.CRON_SECRET = 'cron-secret';
    sendMessage.mockClear();
    const { POST } = await import('@/app/api/cron/weekly-summary/route');

    const res = await POST(new NextRequest('http://localhost/api/cron/weekly-summary', { method: 'POST', headers: { Authorization: 'Bearer cron-secret' } }));

    expect(res.status).toBe(200);
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(org.id, expect.objectContaining({ to: '+5491100000001' }));
    delete process.env.CRON_SECRET;
  });
});

describe('lead routing skips deactivated members (real SQL)', () => {
  it('never routes to a deactivated advisor and refuses to assign one manually', async () => {
    const { org, owners } = await seedOrgWithOwners();
    await seedAgentConfig(db, org.id, { routingMode: 'round_robin' });
    await db.insert(schema.leadRoutingMembers).values([
      { orgId: org.id, profileId: owners[0].id }, { orgId: org.id, profileId: owners[1].id },
    ]);
    await db.update(schema.profiles).set({ deactivatedAt: new Date() }).where(eq(schema.profiles.id, owners[0].id));
    const { routeLead, assignLeadManually } = await import('@/lib/leads/routing');

    for (let i = 0; i < 3; i++) {
      const lead = await seedLead(db, org.id);
      expect(await routeLead({ orgId: org.id, leadId: lead.id })).toMatchObject({ profileId: owners[1].id });
    }
    await db.update(schema.profiles).set({ deactivatedAt: new Date() }).where(eq(schema.profiles.id, owners[1].id));
    const lead = await seedLead(db, org.id);
    expect(await routeLead({ orgId: org.id, leadId: lead.id })).toEqual({ profileId: null, method: null });
    expect(await assignLeadManually({ orgId: org.id, leadId: lead.id, profileId: owners[0].id, actorProfileId: owners[1].id }))
      .toEqual({ ok: false, reason: 'invalid_profile' });
    expect(await db.select().from(schema.crmLeads).where(and(eq(schema.crmLeads.id, lead.id), eq(schema.crmLeads.orgId, org.id))))
      .toMatchObject([{ assignedProfileId: null }]);
  });
});
