import { describe, it, expect } from 'vitest';
import { AUDIT_PAGE_SIZE, resolveActivityRange, resolveAuditFilters } from '@/lib/activity/filters';

describe('resolveActivityRange', () => {
  it('returns an open range without params', () => {
    expect(resolveActivityRange({})).toEqual({ from: undefined, to: undefined });
  });

  it('starts at from midnight UTC and ends after the whole to day', () => {
    const range = resolveActivityRange({ from: '2026-11-01', to: '2026-11-30' });
    expect(range.from?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(range.to?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('ignores malformed dates', () => {
    expect(resolveActivityRange({ from: 'yesterday', to: '2026-13-45' })).toEqual({ from: undefined, to: undefined });
  });
});

describe('resolveAuditFilters', () => {
  const ACTOR = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

  it('defaults to first page with no filters', () => {
    expect(resolveAuditFilters({})).toEqual({ actorId: undefined, module: undefined, range: { from: undefined, to: undefined }, page: 1 });
  });

  it('keeps valid actor, module, range and page', () => {
    const filters = resolveAuditFilters({ actor: ACTOR, module: 'payments', from: '2026-11-01', page: '3' });
    expect(filters.actorId).toBe(ACTOR);
    expect(filters.module).toBe('payments');
    expect(filters.range.from?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(filters.page).toBe(3);
  });

  it('drops a non-uuid actor and an unknown module', () => {
    const filters = resolveAuditFilters({ actor: "x' OR 1=1", module: 'secrets' });
    expect(filters.actorId).toBeUndefined();
    expect(filters.module).toBeUndefined();
  });

  it('falls back to page 1 for invalid pages and caps huge ones', () => {
    expect(resolveAuditFilters({ page: '-2' }).page).toBe(1);
    expect(resolveAuditFilters({ page: '1.5' }).page).toBe(1);
    expect(resolveAuditFilters({ page: 'abc' }).page).toBe(1);
    expect(resolveAuditFilters({ page: '999999' }).page).toBe(1000);
  });

  it('exposes a bounded page size', () => {
    expect(AUDIT_PAGE_SIZE).toBeGreaterThan(0);
    expect(AUDIT_PAGE_SIZE).toBeLessThanOrEqual(100);
  });
});
