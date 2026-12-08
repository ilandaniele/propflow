import { describe, it, expect, vi, beforeEach } from 'vitest';

let requireStaffImpl: (area: string, access: string) => Promise<{ orgId: string; userId: string }>;
let rateLimitOk = true;
const syncJournal = vi.fn();
const journalLinesFor = vi.fn();
const trialBalance = vi.fn();

vi.mock('@/lib/auth/guards', () => ({ requireStaff: (area: string, access: string) => requireStaffImpl(area, access) }));
vi.mock('@/lib/ratelimit', () => ({ mutationRateLimit: () => ({ success: rateLimitOk }) }));
vi.mock('@/lib/accounting/sync', () => ({ syncJournal: (...a: unknown[]) => syncJournal(...a) }));
vi.mock('@/lib/accounting/books', () => ({
  journalLinesFor: (...a: unknown[]) => journalLinesFor(...a),
  ledgerLines: async () => [],
  trialBalance: (...a: unknown[]) => trialBalance(...a),
}));

import { GET } from '@/app/api/admin/accounting/export/route';

const get = (query: string) => GET(new Request(`http://localhost/api/admin/accounting/export${query}`));

beforeEach(() => {
  vi.clearAllMocks();
  rateLimitOk = true;
  requireStaffImpl = async () => ({ orgId: 'org-1', userId: 'user-1' });
  syncJournal.mockResolvedValue({ status: 'synced', inserted: 0, removed: 0, locked: 0 });
  journalLinesFor.mockResolvedValue([]);
  trialBalance.mockResolvedValue([]);
});

describe('GET /api/admin/accounting/export', () => {
  it('401 when signed out, 403 without finance access', async () => {
    requireStaffImpl = async () => { throw new Error('UNAUTHORIZED'); };
    expect((await get('?month=2026-10')).status).toBe(401);
    requireStaffImpl = async () => { throw new Error('FORBIDDEN'); };
    expect((await get('?month=2026-10')).status).toBe(403);
  });

  it('requires finance read', async () => {
    const calls: string[] = [];
    requireStaffImpl = async (area, access) => { calls.push(`${area}:${access}`); return { orgId: 'org-1', userId: 'user-1' }; };
    await get('?month=2026-10');
    expect(calls).toEqual(['finance:read']);
  });

  it('429 when rate limited', async () => {
    rateLimitOk = false;
    expect((await get('?month=2026-10')).status).toBe(429);
  });

  it('400 on missing or invalid month or book', async () => {
    expect((await get('')).status).toBe(400);
    expect((await get('?month=2026-13')).status).toBe(400);
    expect((await get('?month=2026-10&book=cash')).status).toBe(400);
    expect(syncJournal).not.toHaveBeenCalled();
  });

  it('200 journal CSV scoped to the caller org, synced first', async () => {
    journalLinesFor.mockResolvedValue([{
      entryId: 'e1', entryDate: '2026-10-05', description: 'Cobro alquiler - Ana', currency: 'PEN', sourceType: 'payment',
      sourceId: 'p1', accountCode: '1041', accountName: 'Bancos', debitCents: 90000, creditCents: 0,
    }]);
    const res = await get('?month=2026-10');
    expect(res.status).toBe(200);
    expect(syncJournal).toHaveBeenCalledWith('org-1', '2026-10');
    expect(journalLinesFor).toHaveBeenCalledWith('org-1', '2026-10');
    expect(res.headers.get('content-disposition')).toContain('libro-diario-2026-10.csv');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).toContain('2026-10-05,1,1041,Cobro alquiler - Ana,900.00,0.00,PEN,p1');
  });

  it('exports the trial balance book', async () => {
    const res = await get('?month=2026-10&book=trial-balance');
    expect(res.headers.get('content-disposition')).toContain('balance-comprobacion-2026-10.csv');
    expect(trialBalance).toHaveBeenCalledWith('org-1', '2026-10');
  });
});
