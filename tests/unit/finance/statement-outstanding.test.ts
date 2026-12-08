import { describe, it, expect } from 'vitest';
import { splitOutstanding } from '@/lib/finance/statement-outstanding';
import { formatDmy } from '@/lib/finance/format-date';

const TODAY = '2026-11-22';

describe('splitOutstanding', () => {
  it('splits unpaid charges by due date against today', () => {
    const split = splitOutstanding(
      [{ amount: 100, dueDate: '2026-10-05' }, { amount: 200, dueDate: '2026-11-22' }, { amount: 300, dueDate: '2026-12-05' }],
      0,
      TODAY,
      null,
    );
    expect(split).toEqual({ overdue: 100, upcoming: 500 });
  });

  it('applies payments to the oldest due date first', () => {
    const split = splitOutstanding(
      [{ amount: 100, dueDate: '2026-10-05' }, { amount: 100, dueDate: '2026-11-05' }, { amount: 100, dueDate: '2026-12-05' }],
      150,
      TODAY,
      null,
    );
    expect(split).toEqual({ overdue: 50, upcoming: 100 });
  });

  it('treats a charge due today as not yet overdue', () => {
    expect(splitOutstanding([{ amount: 80, dueDate: TODAY }], 0, TODAY, null)).toEqual({ overdue: 0, upcoming: 80 });
  });

  it('falls back to the statement due date, then to upcoming', () => {
    const charges = [{ amount: 60, dueDate: null }];
    expect(splitOutstanding(charges, 0, TODAY, '2026-11-10')).toEqual({ overdue: 60, upcoming: 0 });
    expect(splitOutstanding(charges, 0, TODAY, null)).toEqual({ overdue: 0, upcoming: 60 });
  });

  it('returns zeros when payments cover everything or there are no charges', () => {
    expect(splitOutstanding([{ amount: 100, dueDate: '2026-10-05' }], 500, TODAY, null)).toEqual({ overdue: 0, upcoming: 0 });
    expect(splitOutstanding([], 0, TODAY, null)).toEqual({ overdue: 0, upcoming: 0 });
  });

  it('rounds to cents', () => {
    const split = splitOutstanding([{ amount: 10.1, dueDate: '2026-12-01' }, { amount: 0.2, dueDate: '2026-12-01' }], 0, TODAY, null);
    expect(split.upcoming).toBe(10.3);
  });
});

describe('formatDmy', () => {
  it('renders dd/mm/yyyy and an em dash for empty values', () => {
    expect(formatDmy('2026-11-05')).toBe('05/11/2026');
    expect(formatDmy('2026-11-05T10:00:00Z')).toBe('05/11/2026');
    expect(formatDmy(null)).toBe('—');
  });
});
