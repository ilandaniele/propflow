import { describe, it, expect } from 'vitest';
import { addDaysIso, canEmailNotice, isWithinDueWindow, pickNoticeChannel, takeWithinBudget } from '@/lib/notifications/billing-notice-plan';

const base = { email: 'a@b.pe', whatsappPhone: '+51999999999', whatsappOptIn: true, paymentDueEmail: null };

describe('pickNoticeChannel', () => {
  it('prefers WhatsApp when opted in', () => {
    expect(pickNoticeChannel(base)).toBe('whatsapp');
  });

  it('falls back to email without WhatsApp opt-in or phone', () => {
    expect(pickNoticeChannel({ ...base, whatsappOptIn: false })).toBe('email');
    expect(pickNoticeChannel({ ...base, whatsappPhone: null })).toBe('email');
  });

  it('respects the payment email opt-out and missing contacts', () => {
    expect(pickNoticeChannel({ ...base, whatsappOptIn: false, paymentDueEmail: false })).toBeNull();
    expect(pickNoticeChannel({ ...base, whatsappPhone: null, email: null })).toBeNull();
  });
});

describe('canEmailNotice', () => {
  it('needs an email and no opt-out', () => {
    expect(canEmailNotice(base)).toBe(true);
    expect(canEmailNotice({ ...base, email: null })).toBe(false);
    expect(canEmailNotice({ ...base, email: '' })).toBe(false);
    expect(canEmailNotice({ ...base, paymentDueEmail: false })).toBe(false);
  });
});

describe('takeWithinBudget', () => {
  const sendable = (id: string) => ({ ...base, id });
  const inboxOnly = (id: string) => ({ ...base, id, email: null, whatsappPhone: null });

  it('counts only rows with an external channel against the budget, keeping order', () => {
    const rows = [inboxOnly('a'), sendable('b'), inboxOnly('c'), sendable('d'), sendable('e'), inboxOnly('f')];
    expect(takeWithinBudget(rows, 2).map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'f']);
  });

  it('takes nothing sendable with a zero budget but still serves inbox-only rows', () => {
    expect(takeWithinBudget([sendable('a'), inboxOnly('b')], 0).map((r) => r.id)).toEqual(['b']);
  });
});

describe('due window', () => {
  it('adds days across month and year ends', () => {
    expect(addDaysIso('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysIso('2026-02-27', 2)).toBe('2026-03-01');
  });

  it('is inclusive on both ends', () => {
    expect(isWithinDueWindow('2026-12-08', '2026-12-08', 3)).toBe(true);
    expect(isWithinDueWindow('2026-12-11', '2026-12-08', 3)).toBe(true);
    expect(isWithinDueWindow('2026-12-12', '2026-12-08', 3)).toBe(false);
    expect(isWithinDueWindow('2026-12-07', '2026-12-08', 3)).toBe(false);
    expect(isWithinDueWindow(null, '2026-12-08', 3)).toBe(false);
  });
});
