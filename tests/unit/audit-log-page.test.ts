import { describe, it, expect, vi, beforeEach } from 'vitest';

class RedirectError extends Error {
  constructor(public readonly destination: string) {
    super(`REDIRECT:${destination}`);
  }
}

const { requireAdmin, listAuditLog, listAuditActors } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  listAuditLog: vi.fn(),
  listAuditActors: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new RedirectError(url); }),
}));
vi.mock('next-intl/server', () => ({ getTranslations: vi.fn(async () => (key: string) => key) }));
vi.mock('@/lib/auth/guards', () => ({ requireAdmin }));
vi.mock('@/lib/activity/queries', () => ({ listAuditLog, listAuditActors }));
vi.mock('@/components/activity/AuditLog', () => ({ AuditLog: () => null }));

import AuditLogPage from '@/app/dashboard/admin/audit-log/page';

const render = (params: Record<string, string> = {}) => AuditLogPage({ searchParams: Promise.resolve(params) });

describe('audit log page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listAuditLog.mockResolvedValue({ events: [], hasNext: false });
    listAuditActors.mockResolvedValue([]);
  });

  it('redirects anonymous users to login (401)', async () => {
    requireAdmin.mockRejectedValue(new Error('UNAUTHORIZED'));
    await expect(render()).rejects.toMatchObject({ destination: '/login' });
    expect(listAuditLog).not.toHaveBeenCalled();
  });

  it('redirects staff and non-admins to the dashboard (403)', async () => {
    requireAdmin.mockRejectedValue(new Error('FORBIDDEN'));
    await expect(render()).rejects.toMatchObject({ destination: '/dashboard' });
    expect(listAuditLog).not.toHaveBeenCalled();
  });

  it('scopes queries to the session org, ignoring any org in the URL', async () => {
    requireAdmin.mockResolvedValue({ userId: 'u1', orgId: 'org-own' });
    await render({ orgId: 'org-other', module: 'payments', page: '2' });
    expect(listAuditLog).toHaveBeenCalledWith('org-own', expect.objectContaining({ module: 'payments', page: 2 }));
    expect(listAuditActors).toHaveBeenCalledWith('org-own');
  });
});
