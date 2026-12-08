import { describe, it, expect, vi } from 'vitest';
import type { AuthContext } from '@/lib/auth/guards';
import { canStaffRead, canStaffWrite, isTenantOrFullAdmin } from '@/lib/auth/guards';
import { InviteTeamMemberSchema, RegisterWithTeamInviteSchema, TEAM_ROLES } from '@/lib/schemas/team';
import { maskEmail } from '@/lib/mask-email';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/memberships/active-org', () => ({ resolveActiveOrg: vi.fn() }));

const ctxOf = (role: 'admin' | 'tenant', staffRole: AuthContext['staffRole']) =>
  ({ userId: 'u', orgId: 'o', role, staffRole, profile: { id: 'p' } }) as unknown as AuthContext;

describe('module access helpers', () => {
  it('full admins and tenants pass every check', () => {
    for (const ctx of [ctxOf('admin', null), ctxOf('tenant', null)]) {
      expect(isTenantOrFullAdmin(ctx)).toBe(true);
      expect(canStaffRead(ctx, 'finance')).toBe(true);
      expect(canStaffWrite(ctx, 'operations')).toBe(true);
    }
  });

  it('restricted staff are never treated as full admins', () => {
    for (const role of ['finance', 'operations', 'viewer'] as const) {
      expect(isTenantOrFullAdmin(ctxOf('admin', role))).toBe(false);
    }
  });

  it('staff read and write only their allowed areas', () => {
    expect(canStaffRead(ctxOf('admin', 'viewer'), 'finance')).toBe(true);
    expect(canStaffWrite(ctxOf('admin', 'viewer'), 'finance')).toBe(false);
    expect(canStaffRead(ctxOf('admin', 'operations'), 'finance')).toBe(false);
    expect(canStaffWrite(ctxOf('admin', 'operations'), 'operations')).toBe(true);
    expect(canStaffWrite(ctxOf('admin', 'finance'), 'operations')).toBe(false);
  });
});

describe('team schemas', () => {
  it('normalizes the invite email and accepts every team role', () => {
    for (const role of TEAM_ROLES) {
      expect(InviteTeamMemberSchema.parse({ email: '  Ana@Example.COM ', role })).toEqual({ email: 'ana@example.com', role });
    }
  });

  it('rejects unknown roles, bad emails and weak sign-up input', () => {
    expect(InviteTeamMemberSchema.safeParse({ email: 'ana@example.com', role: 'owner' }).success).toBe(false);
    expect(InviteTeamMemberSchema.safeParse({ email: 'not-an-email', role: 'viewer' }).success).toBe(false);
    const token = 'x'.repeat(43);
    expect(RegisterWithTeamInviteSchema.safeParse({ token, name: 'Ana', password: 'short' }).success).toBe(false);
    expect(RegisterWithTeamInviteSchema.safeParse({ token: 'short', name: 'Ana', password: 'long-enough-1' }).success).toBe(false);
    expect(RegisterWithTeamInviteSchema.safeParse({ token, name: 'Ana', password: 'long-enough-1' }).success).toBe(true);
  });
});

describe('maskEmail', () => {
  it('hides the local part', () => {
    expect(maskEmail('ana.perez@example.com')).toBe('an***@example.com');
    expect(maskEmail('a@example.com')).toBe('a***@example.com');
    expect(maskEmail('broken')).toBe('***');
  });
});
