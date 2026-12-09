import { describe, it, expect } from 'vitest';
import { canAccess, canAccessPayroll, homePathFor, isStaffRole, navHrefsFor } from '@/lib/auth/permissions';

describe('canAccess', () => {
  it('full admin (null) reads and writes every area', () => {
    for (const area of ['finance', 'operations'] as const) {
      expect(canAccess(null, area, 'read')).toBe(true);
      expect(canAccess(null, area, 'write')).toBe(true);
    }
  });

  it('viewer reads every area but writes none', () => {
    expect(canAccess('viewer', 'finance', 'read')).toBe(true);
    expect(canAccess('viewer', 'operations', 'read')).toBe(true);
    expect(canAccess('viewer', 'finance', 'write')).toBe(false);
    expect(canAccess('viewer', 'operations', 'write')).toBe(false);
  });

  it('finance and operations only touch their own area', () => {
    expect(canAccess('finance', 'finance', 'write')).toBe(true);
    expect(canAccess('finance', 'operations', 'read')).toBe(false);
    expect(canAccess('operations', 'operations', 'write')).toBe(true);
    expect(canAccess('operations', 'finance', 'read')).toBe(false);
  });
});

describe('payroll access', () => {
  it('is open to full admins and finance only', () => {
    expect(canAccessPayroll(null)).toBe(true);
    expect(canAccessPayroll('finance')).toBe(true);
    expect(canAccessPayroll('viewer')).toBe(false);
    expect(canAccessPayroll('operations')).toBe(false);
  });

  it('hides the payroll nav entry from viewers', () => {
    expect(navHrefsFor('finance')).toContain('/dashboard/finance/payroll');
    expect(navHrefsFor('viewer')).not.toContain('/dashboard/finance/payroll');
    expect(navHrefsFor('viewer')).toContain('/dashboard/finance');
  });
});

describe('homePathFor / navHrefsFor / isStaffRole', () => {
  it('sends each role to a page it can open', () => {
    expect(homePathFor(null)).toBe('/dashboard');
    expect(homePathFor('finance')).toBe('/dashboard/finance');
    expect(homePathFor('operations')).toBe('/dashboard/incidents');
    expect(homePathFor('viewer')).toBe('/dashboard/incidents');
  });

  it('limits sidebar links for restricted roles', () => {
    expect(navHrefsFor(null)).toBeNull();
    expect(navHrefsFor('finance')).not.toContain('/dashboard/incidents');
    expect(navHrefsFor('operations')).toEqual(['/dashboard', '/dashboard/incidents', '/dashboard/maintenance', '/dashboard/concierge']);
    expect(navHrefsFor('finance')).toContain('/dashboard');
    expect(navHrefsFor('viewer')).toEqual(expect.arrayContaining(['/dashboard/finance', '/dashboard/incidents']));
  });

  it('keeps the exact staff link sets', () => {
    expect(navHrefsFor('finance')).toEqual(['/dashboard', '/dashboard/finance', '/dashboard/finance/utilities', '/dashboard/finance/accounting', '/dashboard/finance/payroll']);
    expect(navHrefsFor('viewer')).toEqual([
      '/dashboard', '/dashboard/finance', '/dashboard/finance/utilities', '/dashboard/finance/accounting',
      '/dashboard/incidents', '/dashboard/maintenance', '/dashboard/concierge',
    ]);
  });

  it('accepts only known roles', () => {
    expect(isStaffRole('viewer')).toBe(true);
    expect(isStaffRole('admin')).toBe(false);
    expect(isStaffRole(null)).toBe(false);
  });
});
