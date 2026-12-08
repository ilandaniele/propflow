import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

const generateDueOrders = vi.hoisted(() => vi.fn(async () => ({ created: 2 })));
vi.mock('@/lib/maintenance/orders', () => ({ generateDueOrders }));

import { POST } from '@/app/api/cron/maintenance-orders/route';

const call = (auth?: string) =>
  POST(new NextRequest('http://localhost/api/cron/maintenance-orders', { method: 'POST', headers: auth ? { authorization: auth } : {} }));

describe('POST /api/cron/maintenance-orders', () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => { process.env.CRON_SECRET = 'test-cron-secret'; generateDueOrders.mockClear(); });
  afterEach(() => { process.env.CRON_SECRET = original; });

  it('generates due orders with the right secret', async () => {
    const res = await call('Bearer test-cron-secret');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', created: 2 });
    expect(generateDueOrders).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/));
  });

  it('rejects a wrong secret', async () => {
    expect((await call('Bearer nope')).status).toBe(401);
    expect(generateDueOrders).not.toHaveBeenCalled();
  });

  it('fails closed without CRON_SECRET', async () => {
    delete process.env.CRON_SECRET;
    expect((await call('Bearer test-cron-secret')).status).toBe(503);
  });

  it('returns 500 when generation throws', async () => {
    generateDueOrders.mockRejectedValueOnce(new Error('boom'));
    expect((await call('Bearer test-cron-secret')).status).toBe(500);
  });
});
