import { describe, it, expect, vi, beforeEach } from 'vitest';

const steps = vi.hoisted(() => ({
  retried: [] as string[],
  runChargeNotices: vi.fn(async () => 3),
  retryReceiptNotices: vi.fn(async () => 1),
}));

vi.mock('@/lib/agent/whatsapp-dispatch', () => ({ sweepStalePendingInbound: async () => 0 }));
vi.mock('@/lib/calendar/sync', () => ({ ensureCalendarSyncJobs: async () => 0 }));
vi.mock('@/lib/agent/voice/scanners', () => ({ scanSpeedToLead: async () => 0, scanVisitConfirmationCalls: async () => 0 }));
vi.mock('@/lib/agent/voice/usage', () => ({ failStaleCalls: async () => 0 }));
vi.mock('@/lib/unit-calendar/sync', () => ({ syncDueUnitCalendars: async () => 0 }));
vi.mock('@/lib/notifications/charge-notices', () => ({ runChargeNotices: steps.runChargeNotices }));
vi.mock('@/lib/receipts/receipt-notice', () => ({ retryReceiptNotices: steps.retryReceiptNotices }));
vi.mock('@/lib/db/retry', () => ({
  withDbRetry: (fn: () => Promise<unknown>, label: string) => { steps.retried.push(label); return fn(); },
}));
vi.mock('@/lib/log', () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { runAgentSweep } from '@/lib/cron/agent-sweep';

beforeEach(() => {
  steps.retried.length = 0;
});

describe('runAgentSweep', () => {
  it('never wraps the budgeted notice steps in the whole-step retry', async () => {
    const result = await runAgentSweep();

    expect(result).toMatchObject({ billingNoticesSent: 3, receiptNoticesRetried: 1, failed: 0 });
    expect(steps.retried).toContain('cron/agent-sweep:staleInboundSwept');
    expect(steps.retried).not.toContain('cron/agent-sweep:billingNoticesSent');
    expect(steps.retried).not.toContain('cron/agent-sweep:receiptNoticesRetried');
  });

  it('counts a throwing notice step as failed without stopping the sweep', async () => {
    steps.runChargeNotices.mockRejectedValueOnce(new Error('db down'));
    const result = await runAgentSweep();
    expect(result).toMatchObject({ billingNoticesSent: 0, receiptNoticesRetried: 1, failed: 1 });
  });
});
