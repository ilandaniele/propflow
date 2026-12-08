import { describe, it, expect, vi, beforeEach } from 'vitest';

let requireStaffImpl: (area: string, access: string) => Promise<{ orgId: string; userId: string }>;
let rateLimitOk = true;
const lib = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  createAccount: vi.fn(),
  updateAccount: vi.fn(),
  deleteAccount: vi.fn(),
  createManualEntry: vi.fn(),
  deleteManualEntry: vi.fn(),
  syncJournal: vi.fn(),
  journalPage: vi.fn(),
}));

vi.mock('@/lib/auth/guards', () => ({ requireStaff: (area: string, access: string) => requireStaffImpl(area, access) }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: () => ({ success: rateLimitOk }) }));
vi.mock('@/lib/accounting/accounts', () => ({
  listAccounts: lib.listAccounts, createAccount: lib.createAccount, updateAccount: lib.updateAccount, deleteAccount: lib.deleteAccount,
}));
vi.mock('@/lib/accounting/manual-entries', () => ({ createManualEntry: lib.createManualEntry, deleteManualEntry: lib.deleteManualEntry }));
vi.mock('@/lib/accounting/sync', () => ({ syncJournal: lib.syncJournal }));
vi.mock('@/lib/accounting/books', () => ({ journalPage: lib.journalPage }));

import * as accountsRoute from '@/app/api/admin/accounting/accounts/route';
import * as accountRoute from '@/app/api/admin/accounting/accounts/[id]/route';
import * as entriesRoute from '@/app/api/admin/accounting/entries/route';
import * as entryRoute from '@/app/api/admin/accounting/entries/[id]/route';

const ID = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const url = (path: string) => `http://localhost/api/admin/accounting${path}`;
const json = (path: string, method: string, body: unknown) =>
  new Request(url(path), { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const balancedEntry = { entryDate: '2026-10-05', description: 'Ajuste', lines: [{ accountId: ID, debit: '10' }, { accountId: ID2, credit: '10' }] };

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitOk = true;
  requireStaffImpl = async () => ({ orgId: 'org-1', userId: 'user-1' });
  lib.syncJournal.mockResolvedValue({ status: 'synced', inserted: 0, removed: 0, locked: 0 });
});

describe('auth on every accounting route', () => {
  const calls: Array<[string, () => Promise<Response>, string]> = [
    ['GET accounts', () => accountsRoute.GET(new Request(url('/accounts'))), 'read'],
    ['POST accounts', () => accountsRoute.POST(json('/accounts', 'POST', {})), 'write'],
    ['PATCH account', () => accountRoute.PATCH(json(`/accounts/${ID}`, 'PATCH', {}), params(ID)), 'write'],
    ['DELETE account', () => accountRoute.DELETE(new Request(url(`/accounts/${ID}`)), params(ID)), 'write'],
    ['GET entries', () => entriesRoute.GET(new Request(url('/entries?period=2026-10'))), 'read'],
    ['POST entries', () => entriesRoute.POST(json('/entries', 'POST', {})), 'write'],
    ['DELETE entry', () => entryRoute.DELETE(new Request(url(`/entries/${ID}`)), params(ID)), 'write'],
  ];

  it.each(calls)('%s: 401 signed out, 403 forbidden, 429 rate limited, finance %s gate', async (_name, call, access) => {
    requireStaffImpl = async () => { throw new Error('UNAUTHORIZED'); };
    expect((await call()).status).toBe(401);
    requireStaffImpl = async () => { throw new Error('FORBIDDEN'); };
    expect((await call()).status).toBe(403);
    const seen: string[] = [];
    requireStaffImpl = async (area, level) => { seen.push(`${area}:${level}`); return { orgId: 'org-1', userId: 'user-1' }; };
    rateLimitOk = false;
    expect((await call()).status).toBe(429);
    expect(seen).toEqual([`finance:${access}`]);
    expect(Object.values(lib).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});

describe('accounts', () => {
  it('lists paginated, scoped to caller org, capping page size', async () => {
    lib.listAccounts.mockResolvedValue({ items: [], hasMore: true });
    const res = await accountsRoute.GET(new Request(url('/accounts?page=2&pageSize=10')));
    expect(await res.json()).toEqual({ items: [], page: 2, pageSize: 10, hasMore: true });
    expect(lib.listAccounts).toHaveBeenCalledWith('org-1', 2, 10);
    expect((await accountsRoute.GET(new Request(url('/accounts?pageSize=1000')))).status).toBe(400);
  });

  it('creates (201), validates (400) and maps duplicates to 409', async () => {
    const body = { code: '1041', name: 'Bancos', type: 'asset', postingRole: 'bank' };
    lib.createAccount.mockResolvedValue({ id: ID, ...body, active: true });
    expect((await accountsRoute.POST(json('/accounts', 'POST', body))).status).toBe(201);
    expect(lib.createAccount).toHaveBeenCalledWith('org-1', body);
    expect((await accountsRoute.POST(json('/accounts', 'POST', { ...body, type: 'nope' }))).status).toBe(400);
    lib.createAccount.mockRejectedValue(new Error('UNIQUE constraint failed: chart_accounts.code'));
    expect((await accountsRoute.POST(json('/accounts', 'POST', body))).status).toBe(409);
  });

  it('PATCH another org account is 404, bad id is 400', async () => {
    lib.updateAccount.mockResolvedValue(null);
    expect((await accountRoute.PATCH(json(`/accounts/${ID}`, 'PATCH', { active: false }), params(ID))).status).toBe(404);
    expect(lib.updateAccount).toHaveBeenCalledWith('org-1', ID, { active: false });
    expect((await accountRoute.PATCH(json('/accounts/x', 'PATCH', { active: false }), params('x'))).status).toBe(400);
  });

  it('DELETE maps results', async () => {
    const del = () => accountRoute.DELETE(new Request(url(`/accounts/${ID}`)), params(ID));
    lib.deleteAccount.mockResolvedValue('not_found');
    expect((await del()).status).toBe(404);
    lib.deleteAccount.mockResolvedValue('in_use');
    const inUse = await del();
    expect(inUse.status).toBe(409);
    expect((await inUse.json()).error.code).toBe('ACCOUNT_IN_USE');
    lib.deleteAccount.mockResolvedValue('deleted');
    expect((await del()).status).toBe(204);
  });
});

describe('entries', () => {
  it('GET syncs then pages the journal', async () => {
    lib.journalPage.mockResolvedValue({ items: [], page: 1, pageSize: 50, hasMore: false });
    const res = await entriesRoute.GET(new Request(url('/entries?period=2026-10')));
    expect(await res.json()).toMatchObject({ items: [], sync: 'synced' });
    expect(lib.syncJournal).toHaveBeenCalledWith('org-1', '2026-10');
    expect(lib.journalPage).toHaveBeenCalledWith('org-1', '2026-10', 1, 50);
    expect((await entriesRoute.GET(new Request(url('/entries?period=bad')))).status).toBe(400);
  });

  it('POST rejects unbalanced entries without touching the DB', async () => {
    const res = await entriesRoute.POST(json('/entries', 'POST', { ...balancedEntry, lines: [{ accountId: ID, debit: '10' }, { accountId: ID2, credit: '9' }] }));
    expect(res.status).toBe(400);
    expect(lib.createManualEntry).not.toHaveBeenCalled();
  });

  it('POST maps created, closed period and foreign account', async () => {
    const post = () => entriesRoute.POST(json('/entries', 'POST', balancedEntry));
    lib.createManualEntry.mockResolvedValue({ status: 'created', id: ID });
    const created = await post();
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ id: ID });
    expect(lib.createManualEntry.mock.calls[0].slice(0, 2)).toEqual(['org-1', 'user-1']);
    lib.createManualEntry.mockResolvedValue({ status: 'period_closed', period: '2026-10' });
    expect((await post()).status).toBe(423);
    lib.createManualEntry.mockResolvedValue({ status: 'invalid_account' });
    expect((await post()).status).toBe(400);
  });

  it('DELETE maps results', async () => {
    const del = () => entryRoute.DELETE(new Request(url(`/entries/${ID}`)), params(ID));
    for (const [status, code] of [['not_found', 404], ['not_manual', 409], ['deleted', 204]] as const) {
      lib.deleteManualEntry.mockResolvedValue({ status });
      expect((await del()).status).toBe(code);
    }
    lib.deleteManualEntry.mockResolvedValue({ status: 'period_closed', period: '2026-09' });
    expect((await del()).status).toBe(423);
    expect(lib.deleteManualEntry).toHaveBeenCalledWith('org-1', ID);
  });

  it('500 without leaking details when the handler throws', async () => {
    lib.deleteManualEntry.mockRejectedValue(new Error('D1_ERROR secret detail'));
    const res = await entryRoute.DELETE(new Request(url(`/entries/${ID}`)), params(ID));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});
