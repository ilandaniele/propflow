import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { AuthContext } from '@/lib/auth/guards';

const session = vi.hoisted(() => ({ ctx: null as unknown }));

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/memberships/active-org', () => ({ resolveActiveOrg: vi.fn() }));
vi.mock('@/lib/auth/guards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth/guards')>()),
  requireUser: vi.fn(async () => {
    if (!session.ctx) throw new Error('UNAUTHORIZED');
    return session.ctx;
  }),
}));
vi.mock('@/lib/ratelimit', () => ({
  aiChatRateLimit: vi.fn(() => ({ success: false })),
  ocrRateLimit: vi.fn(() => ({ success: false })),
}));
vi.mock('@/lib/storage/index', () => ({ getSignedUrl: vi.fn(async () => 'https://r2.example/signed') }));
vi.mock('@anthropic-ai/sdk', () => ({ default: class {} }));
vi.mock('@/lib/env', () => ({ assertServerEnv: vi.fn() }));
vi.mock('@/lib/ai/assistant', () => ({ buildOrgContext: vi.fn(), buildSystemPrompt: vi.fn(), redactPiiFromUserMessage: vi.fn() }));
vi.mock('@/lib/ai/budget', () => ({ checkAndIncrementBudget: vi.fn(), refundBudget: vi.fn(), DAILY_TOKEN_BUDGET: 1 }));

const ctxOf = (role: 'admin' | 'tenant', staffRole: AuthContext['staffRole']) =>
  ({ userId: 'u', orgId: 'org-1', role, staffRole, profile: { id: 'u' } }) as unknown as AuthContext;

const request = (path: string) => new NextRequest(`http://localhost${path}`, { method: 'POST', body: '{}' });

const FULL_ADMIN = ctxOf('admin', null);
const TENANT = ctxOf('tenant', null);
const FINANCE = ctxOf('admin', 'finance');
const OPERATIONS = ctxOf('admin', 'operations');
const VIEWER = ctxOf('admin', 'viewer');

beforeEach(() => {
  session.ctx = null;
});

describe('POST /api/ai/chat', () => {
  const call = async () => (await import('@/app/api/ai/chat/route')).POST(request('/api/ai/chat'));

  it('403s restricted staff and lets full admins and tenants through to the rate limiter', async () => {
    for (const ctx of [FINANCE, OPERATIONS, VIEWER]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(403);
    }
    for (const ctx of [FULL_ADMIN, TENANT]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(429);
    }
  });

  it('401s when unauthenticated', async () => {
    expect((await call()).status).toBe(401);
  });
});

describe('POST /api/receipts/ocr', () => {
  const call = async () => (await import('@/app/api/receipts/ocr/route')).POST(request('/api/receipts/ocr'));

  it('403s everyone without finance write access', async () => {
    for (const ctx of [OPERATIONS, VIEWER]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(403);
    }
    for (const ctx of [FULL_ADMIN, FINANCE]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(429);
    }
  });
});

describe('GET /api/tenant-avatar', () => {
  const call = async () => (await import('@/app/api/tenant-avatar/route')).GET(new NextRequest('http://localhost/api/tenant-avatar?path=other-org/x.png'));

  it('403s restricted staff; full admins and tenants reach the path check', async () => {
    for (const ctx of [FINANCE, OPERATIONS, VIEWER]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(403);
    }
    for (const ctx of [FULL_ADMIN, TENANT]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(404);
    }
  });
});

describe('GET /api/incident-photo', () => {
  const call = async () => (await import('@/app/api/incident-photo/route')).GET(new NextRequest('http://localhost/api/incident-photo'));

  it('403s staff without operations read access; the rest reach input validation', async () => {
    session.ctx = FINANCE;
    expect((await call()).status).toBe(403);
    for (const ctx of [FULL_ADMIN, OPERATIONS, VIEWER, TENANT]) {
      session.ctx = ctx;
      expect((await call()).status).toBe(400);
    }
  });

  it('401s when unauthenticated', async () => {
    expect((await call()).status).toBe(401);
  });
});
