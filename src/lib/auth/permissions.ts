import { navHrefsInArea } from '@/lib/nav/admin-nav';

export const STAFF_ROLES = ['finance', 'operations', 'viewer'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export type StaffArea = 'finance' | 'operations';
export type StaffAccess = 'read' | 'write';

const WRITABLE_AREA: Record<StaffRole, StaffArea | null> = {
  finance: 'finance',
  operations: 'operations',
  viewer: null,
};

/** A null staff role means a full admin: every area, read and write. */
export function canAccess(role: StaffRole | null, area: StaffArea, access: StaffAccess): boolean {
  if (role === null) return true;
  if (role === 'viewer') return access === 'read';
  return WRITABLE_AREA[role] === area;
}

/** Payroll holds personal data, so only full admins and the finance role see it (not viewers). */
export function canAccessPayroll(role: StaffRole | null): boolean {
  return role === null || role === 'finance';
}

export function homePathFor(role: StaffRole | null): string {
  if (role === 'finance') return '/dashboard/finance';
  if (role === 'operations' || role === 'viewer') return '/dashboard/incidents';
  return '/dashboard';
}

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === 'string' && (STAFF_ROLES as readonly string[]).includes(value);
}

const SHARED_NAV = navHrefsInArea('shared');
const FINANCE_NAV = navHrefsInArea('finance');
const OPERATIONS_NAV = navHrefsInArea('operations');
const PAYROLL_HREF = '/dashboard/finance/payroll';
/** Viewers read the finance area, but payroll is personal data and stays hidden from them. */
const VIEWER_FINANCE_NAV = FINANCE_NAV.filter((href) => href !== PAYROLL_HREF);

/** Sidebar links a restricted staff role may see; null means every link. */
export function navHrefsFor(role: StaffRole | null): string[] | null {
  if (role === null) return null;
  if (role === 'finance') return [...SHARED_NAV, ...FINANCE_NAV];
  if (role === 'operations') return [...SHARED_NAV, ...OPERATIONS_NAV];
  return [...SHARED_NAV, ...VIEWER_FINANCE_NAV, ...OPERATIONS_NAV];
}
