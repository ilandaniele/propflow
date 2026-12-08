import { describe, expect, it } from 'vitest';
import { allowedTransitions, canTransition, isMaintenanceStatus, transitionPatch } from '@/lib/maintenance/status';

describe('maintenance status transitions', () => {
  it('lets an open order start or be resolved directly', () => {
    expect(canTransition('pending', 'in_progress')).toBe(true);
    expect(canTransition('pending', 'solved')).toBe(true);
  });

  it('lets an order in progress go back to open or be resolved', () => {
    expect(canTransition('in_progress', 'pending')).toBe(true);
    expect(canTransition('in_progress', 'solved')).toBe(true);
  });

  it('only reopens a resolved order as in progress', () => {
    expect(canTransition('solved', 'in_progress')).toBe(true);
    expect(canTransition('solved', 'pending')).toBe(false);
  });

  it('rejects no-op and unknown transitions', () => {
    expect(canTransition('pending', 'pending')).toBe(false);
    expect(canTransition('pending', 'closed')).toBe(false);
    expect(canTransition('closed', 'pending')).toBe(false);
    expect(allowedTransitions('bogus')).toEqual([]);
    expect(isMaintenanceStatus('solved')).toBe(true);
    expect(isMaintenanceStatus('open')).toBe(false);
  });

  it('stamps resolvedAt on resolve and clears it otherwise', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    expect(transitionPatch('solved', now)).toEqual({ status: 'solved', resolvedAt: now, updatedAt: now });
    expect(transitionPatch('in_progress', now)).toEqual({ status: 'in_progress', resolvedAt: null, updatedAt: now });
  });
});
