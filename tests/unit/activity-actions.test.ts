import { describe, it, expect, vi, beforeEach } from 'vitest';

const { insertValues, batch, warn } = vi.hoisted(() => ({
  insertValues: vi.fn((rows: unknown) => ({ rows })),
  batch: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: { insert: vi.fn(() => ({ values: insertValues })), batch },
}));
vi.mock('@/lib/log', () => ({ log: { warn } }));

import { ACTIVITY_ACTIONS, ACTIVITY_MODULES, FEED_ACTIONS, isActivityAction, moduleOf } from '@/lib/activity/actions';
import { recordActivity, toActivityRow } from '@/lib/activity/record';

describe('activity actions', () => {
  it('maps every action to a known module', () => {
    for (const action of ACTIVITY_ACTIONS) expect(ACTIVITY_MODULES).toContain(moduleOf(action));
  });

  it('keeps audit actions out of the tenant feed', () => {
    for (const action of ['payment_approved', 'charge_created', 'statement_sent', 'api_key_created', 'expense_recorded'] as const) {
      expect(FEED_ACTIONS as readonly string[]).not.toContain(action);
    }
  });

  it('covers payments, charges, statements and settings', () => {
    expect(moduleOf('payment_approved')).toBe('payments');
    expect(moduleOf('charge_created')).toBe('charges');
    expect(moduleOf('statement_sent')).toBe('statements');
    expect(moduleOf('late_fee_settings_updated')).toBe('settings');
  });

  it('rejects unknown and prototype keys', () => {
    expect(isActivityAction('payment_created')).toBe(true);
    expect(isActivityAction('toString')).toBe(false);
    expect(isActivityAction('drop_table')).toBe(false);
  });
});

describe('recordActivity', () => {
  beforeEach(() => vi.clearAllMocks());

  const base = { orgId: 'org-1', actorId: 'user-1', action: 'payment_approved' as const, resourceType: 'payment' };

  it('derives the module and truncates the summary', () => {
    const row = toActivityRow({ ...base, summary: 'x'.repeat(500) });
    expect(row.module).toBe('payments');
    expect(row.summary).toHaveLength(200);
    expect(row.resourceId).toBeNull();
  });

  it('inserts every event in one batch', async () => {
    await recordActivity([{ ...base, resourceId: 'p1' }, { ...base, resourceId: 'p2' }]);
    expect(batch).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(expect.arrayContaining([
      expect.objectContaining({ resourceId: 'p1', actorId: 'user-1', module: 'payments' }),
      expect.objectContaining({ resourceId: 'p2' }),
    ]));
  });

  it('skips empty input', async () => {
    await recordActivity([]);
    expect(batch).not.toHaveBeenCalled();
  });

  it('never throws when the insert fails', async () => {
    batch.mockRejectedValueOnce(new Error('D1 down'));
    await expect(recordActivity(base)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});
