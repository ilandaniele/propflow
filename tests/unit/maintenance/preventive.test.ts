import { describe, expect, it } from 'vitest';
import { ordersToGenerate, type PreventiveTaskState } from '@/lib/maintenance/preventive';

const task = (over: Partial<PreventiveTaskState> = {}): PreventiveTaskState => ({
  id: 't1', startsOn: '2026-01-15', frequencyMonths: 3, lastDoneOn: null, hasOpenOrder: false, ...over,
});

describe('ordersToGenerate', () => {
  it('generates the first order on the start date', () => {
    expect(ordersToGenerate([task()], '2026-01-15')).toEqual([{ taskId: 't1', dueOn: '2026-01-15' }]);
  });

  it('does not generate before the start date', () => {
    expect(ordersToGenerate([task()], '2026-01-14')).toEqual([]);
  });

  it('schedules the next order N months after the last completion', () => {
    const done = task({ lastDoneOn: '2026-02-10' });
    expect(ordersToGenerate([done], '2026-05-09')).toEqual([]);
    expect(ordersToGenerate([done], '2026-05-10')).toEqual([{ taskId: 't1', dueOn: '2026-05-10' }]);
  });

  it('keeps an overdue order due on its original date (month-end clamp)', () => {
    expect(ordersToGenerate([task({ lastDoneOn: '2026-01-31', frequencyMonths: 1 })], '2026-04-01'))
      .toEqual([{ taskId: 't1', dueOn: '2026-02-28' }]);
  });

  it('skips tasks that already have an open order', () => {
    expect(ordersToGenerate([task({ hasOpenOrder: true })], '2026-12-08')).toEqual([]);
  });
});
