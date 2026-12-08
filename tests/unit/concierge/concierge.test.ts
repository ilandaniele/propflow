import { describe, it, expect } from 'vitest';
import { ageTone, daysWaiting } from '@/lib/concierge/age';
import { pickChannel, type PackageRecipient } from '@/lib/concierge/channel';
import { LogEntrySchema, LogFilterSchema, PickupPackageSchema, RegisterPackageSchema } from '@/lib/concierge/schemas';

const UNIT = '11111111-1111-4111-8111-111111111111';

describe('daysWaiting', () => {
  const received = new Date('2026-12-01T15:00:00Z');

  it('is 0 on the day it arrived', () => {
    expect(daysWaiting(received, new Date('2026-12-02T14:59:59Z'))).toBe(0);
  });

  it('counts whole days', () => {
    expect(daysWaiting(received, new Date('2026-12-04T15:00:00Z'))).toBe(3);
  });

  it('never goes negative on clock skew', () => {
    expect(daysWaiting(received, new Date('2026-11-30T00:00:00Z'))).toBe(0);
  });

  it('flags packages waiting too long', () => {
    expect([0, 2, 3, 6, 7, 30].map(ageTone)).toEqual(['default', 'default', 'warning', 'warning', 'danger', 'danger']);
  });
});

describe('pickChannel', () => {
  const base: PackageRecipient = {
    tenantId: 't', profileId: 'p', fullName: 'Ana', email: 'ana@example.test',
    whatsappPhone: '+51999999999', whatsappOptIn: true, language: 'es', packagesEmail: null,
  };

  it('prefers WhatsApp when opted in', () => {
    expect(pickChannel(base)).toBe('whatsapp');
  });

  it('falls back to email without WhatsApp opt-in', () => {
    expect(pickChannel({ ...base, whatsappOptIn: false })).toBe('email');
  });

  it('respects the package email opt-out', () => {
    expect(pickChannel({ ...base, whatsappOptIn: false, packagesEmail: false })).toBeNull();
  });

  it('skips a tenant with no phone and no email', () => {
    expect(pickChannel({ ...base, whatsappPhone: null, email: null })).toBeNull();
  });
});

describe('concierge schemas', () => {
  it('requires a unit and carrier to register', () => {
    expect(RegisterPackageSchema.safeParse({ unit_id: UNIT, carrier: 'Olva' }).success).toBe(true);
    expect(RegisterPackageSchema.safeParse({ unit_id: 'x', carrier: 'Olva' }).success).toBe(false);
    expect(RegisterPackageSchema.safeParse({ unit_id: UNIT, carrier: '  ' }).success).toBe(false);
  });

  it('requires who picked up', () => {
    expect(PickupPackageSchema.safeParse({ id: UNIT, picked_up_by: '' }).success).toBe(false);
    expect(PickupPackageSchema.parse({ id: UNIT, picked_up_by: ' Ana ' }).picked_up_by).toBe('Ana');
  });

  it('validates log shift and date', () => {
    expect(LogEntrySchema.safeParse({ shift: 'night', entry_date: '2026-12-08', body: 'ok', property_id: '' }).success).toBe(true);
    expect(LogEntrySchema.safeParse({ shift: 'noon', entry_date: '2026-12-08', body: 'ok' }).success).toBe(false);
    expect(LogEntrySchema.safeParse({ shift: 'night', entry_date: '08/12/2026', body: 'ok' }).success).toBe(false);
  });

  it('drops invalid filter values instead of failing', () => {
    expect(LogFilterSchema.parse({ from: 'bad', to: '2026-12-08', shift: 'noon' })).toEqual({ from: undefined, to: '2026-12-08', shift: undefined });
  });
});
