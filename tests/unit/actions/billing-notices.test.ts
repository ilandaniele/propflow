import { describe, it, expect, vi, beforeEach } from 'vitest';

const ORG_UUID = '550e8400-e29b-41d4-a716-446655440010';
const ADMIN_UUID = '550e8400-e29b-41d4-a716-446655440014';

const mockState = {
  role: 'admin' as 'admin' | 'tenant' | null,
  rateLimitSuccess: true,
};

vi.mock('@/lib/auth/guards', () => ({
  requireAdmin: vi.fn().mockImplementation(async () => {
    if (mockState.role === null) throw new Error('UNAUTHORIZED');
    if (mockState.role !== 'admin') throw new Error('FORBIDDEN');
    return { userId: ADMIN_UUID, orgId: ORG_UUID, role: 'admin', profile: { id: ADMIN_UUID } };
  }),
}));

vi.mock('@/lib/ratelimit', () => ({
  mutationRateLimit: vi.fn().mockImplementation(() => ({ success: mockState.rateLimitSuccess })),
}));

vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), adminAction: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const mockPersist = vi.fn();
vi.mock('@/lib/notifications/billing-notice-settings', () => ({
  saveBillingNoticeSettings: (...args: unknown[]) => mockPersist(...args),
}));

import { saveBillingNoticeSettings } from '@/app/actions/billing-notices';

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockState.role = 'admin';
  mockState.rateLimitSuccess = true;
  mockPersist.mockResolvedValue(undefined);
});

describe('saveBillingNoticeSettings', () => {
  it('saves the toggle and days for the admin own org, ignoring any org in the form', async () => {
    const result = await saveBillingNoticeSettings({}, form({ enabled: 'true', dueReminderDays: '5', org_id: 'other-org' }));

    expect(result.error).toBeUndefined();
    expect(mockPersist).toHaveBeenCalledWith(ORG_UUID, { enabled: true, dueReminderDays: 5 });
  });

  it('turns notices off when the unchecked toggle posts false', async () => {
    await saveBillingNoticeSettings({}, form({ enabled: 'false', dueReminderDays: '3' }));

    expect(mockPersist).toHaveBeenCalledWith(ORG_UUID, { enabled: false, dueReminderDays: 3 });
  });

  it('rejects a missing or malformed toggle and out-of-range days', async () => {
    for (const entries of [
      { dueReminderDays: '3' },
      { enabled: 'maybe', dueReminderDays: '3' },
      { enabled: 'true', dueReminderDays: '16' },
      { enabled: 'true', dueReminderDays: '-1' },
    ]) {
      const result = await saveBillingNoticeSettings({}, form(entries));
      expect(result.error).toBeDefined();
    }
    expect(mockPersist).not.toHaveBeenCalled();
  });

  it('refuses non-admins and rate-limited callers', async () => {
    mockState.role = 'tenant';
    expect((await saveBillingNoticeSettings({}, form({ enabled: 'true', dueReminderDays: '3' }))).error).toBeDefined();
    mockState.role = 'admin';
    mockState.rateLimitSuccess = false;
    expect((await saveBillingNoticeSettings({}, form({ enabled: 'true', dueReminderDays: '3' }))).error).toBeDefined();
    expect(mockPersist).not.toHaveBeenCalled();
  });
});
