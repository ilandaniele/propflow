import type { NavIcon } from '@/components/shell/nav-icons';
import type { StaffArea } from '@/lib/auth/permissions';

/** Staff area that may see a link; 'shared' means every restricted staff role. */
export type NavStaffArea = StaffArea | 'shared';

export interface AdminNavItem {
  href: string;
  labelKey: NavIcon;
  staffArea?: NavStaffArea;
}

export interface AdminNavModule {
  key: 'indicators' | 'finance' | 'maintenance' | 'operations' | 'administrative';
  labelKey: string;
  icon: NavIcon;
  items: AdminNavItem[];
}

export const ADMIN_NAV_MODULES: AdminNavModule[] = [
  {
    key: 'indicators',
    labelKey: 'moduleIndicators',
    icon: 'profitability',
    items: [
      { href: '/dashboard', labelKey: 'dashboard', staffArea: 'shared' },
      { href: '/dashboard/executive-brief', labelKey: 'executiveBrief' },
      { href: '/dashboard/ai-analyst', labelKey: 'aiAnalyst' },
      { href: '/dashboard/finance/profitability', labelKey: 'profitability' },
      { href: '/dashboard/finance/occupancy', labelKey: 'occupancyHistory' },
      { href: '/dashboard/reports/average-rent', labelKey: 'averageRent' },
      { href: '/dashboard/reports/manager-performance', labelKey: 'managerPerformance' },
      { href: '/dashboard/forecasting', labelKey: 'forecasting' },
    ],
  },
  {
    key: 'finance',
    labelKey: 'moduleFinance',
    icon: 'finance',
    items: [
      { href: '/dashboard/finance', labelKey: 'finance', staffArea: 'finance' },
      { href: '/dashboard/payments', labelKey: 'payments' },
      { href: '/dashboard/payments/reconciliation', labelKey: 'bankReconciliation' },
      { href: '/dashboard/online-payments', labelKey: 'onlinePayments' },
      { href: '/dashboard/account-statements', labelKey: 'accountStatements' },
      { href: '/dashboard/additional-charges', labelKey: 'additionalCharges' },
      { href: '/dashboard/charge-concepts', labelKey: 'chargeConcepts' },
      { href: '/dashboard/finance/charge-breakdown', labelKey: 'chargeBreakdown' },
      { href: '/dashboard/deposits', labelKey: 'deposits' },
      { href: '/dashboard/rent-adjustments', labelKey: 'rentAdjustments' },
      { href: '/dashboard/pricing', labelKey: 'pricingTables' },
      { href: '/dashboard/finance/utilities', labelKey: 'utilities', staffArea: 'finance' },
      { href: '/dashboard/finance/accounting', labelKey: 'accounting', staffArea: 'finance' },
      { href: '/dashboard/finance/payroll', labelKey: 'payroll', staffArea: 'finance' },
      { href: '/dashboard/cash-accounts', labelKey: 'cashAccounts' },
      { href: '/dashboard/finance/payables', labelKey: 'payables' },
      { href: '/dashboard/budget', labelKey: 'budget' },
      { href: '/dashboard/finance/owner-settlements', labelKey: 'ownerSettlements' },
      { href: '/dashboard/finance/closing', labelKey: 'periodClose' },
      { href: '/dashboard/tax-receipts', labelKey: 'taxReceipts' },
      { href: '/dashboard/einvoices', labelKey: 'einvoices' },
      { href: '/dashboard/finance/rental-tax', labelKey: 'rentalTax' },
    ],
  },
  {
    key: 'maintenance',
    labelKey: 'moduleMaintenance',
    icon: 'maintenance',
    items: [
      { href: '/dashboard/incidents', labelKey: 'incidents', staffArea: 'operations' },
      { href: '/dashboard/maintenance', labelKey: 'maintenance', staffArea: 'operations' },
      { href: '/dashboard/tasks', labelKey: 'tasks' },
      { href: '/dashboard/assets', labelKey: 'assets' },
      { href: '/dashboard/cleaning', labelKey: 'cleaning' },
      { href: '/dashboard/suppliers', labelKey: 'suppliers' },
    ],
  },
  {
    key: 'operations',
    labelKey: 'moduleOperations',
    icon: 'properties',
    items: [
      { href: '/dashboard/properties', labelKey: 'properties' },
      { href: '/dashboard/units', labelKey: 'units' },
      { href: '/dashboard/units/deliveries', labelKey: 'unitDeliveries' },
      { href: '/dashboard/tenants', labelKey: 'tenants' },
      { href: '/dashboard/contracts', labelKey: 'contracts' },
      { href: '/dashboard/leads', labelKey: 'leads' },
      { href: '/dashboard/leads/applications', labelKey: 'rentalApplications' },
      { href: '/dashboard/visits', labelKey: 'visits' },
      { href: '/dashboard/calendar', labelKey: 'calendar' },
      { href: '/dashboard/expirations', labelKey: 'expirations' },
      { href: '/dashboard/reminders', labelKey: 'reminders' },
      { href: '/dashboard/concierge', labelKey: 'concierge', staffArea: 'operations' },
      { href: '/dashboard/visitors', labelKey: 'visitors' },
      { href: '/dashboard/amenities', labelKey: 'amenities' },
      { href: '/dashboard/announcements', labelKey: 'announcements' },
      { href: '/dashboard/community', labelKey: 'community' },
      { href: '/dashboard/polls', labelKey: 'polls' },
      { href: '/dashboard/messages', labelKey: 'tenantMessages' },
      { href: '/dashboard/tenant-feedback', labelKey: 'tenantFeedback' },
      { href: '/dashboard/sanctions', labelKey: 'sanctions' },
      { href: '/dashboard/whatsapp', labelKey: 'whatsapp' },
      { href: '/dashboard/ai-assistant', labelKey: 'aiAssistant' },
      { href: '/dashboard/agent', labelKey: 'agentDashboard' },
      { href: '/dashboard/agent/inbox', labelKey: 'agentInbox' },
      { href: '/dashboard/agent/calls', labelKey: 'agentCalls' },
      { href: '/dashboard/agent/qa', labelKey: 'agentQa' },
      { href: '/dashboard/agent/playground', labelKey: 'agentPlayground' },
      { href: '/dashboard/agent/setup', labelKey: 'agentSetup' },
      { href: '/dashboard/agent/settings', labelKey: 'agentSettings' },
      { href: '/dashboard/agent/widget', labelKey: 'agentWidget' },
    ],
  },
  {
    key: 'administrative',
    labelKey: 'moduleAdministrative',
    icon: 'team',
    items: [
      { href: '/dashboard/responsables', labelKey: 'responsables' },
      { href: '/dashboard/documents', labelKey: 'documents' },
      { href: '/dashboard/staff', labelKey: 'staff' },
      { href: '/dashboard/communities', labelKey: 'communities' },
      { href: '/dashboard/notifications', labelKey: 'adminNotifications' },
      { href: '/dashboard/admin/team', labelKey: 'team' },
      { href: '/dashboard/admin/tenants', labelKey: 'adminTenants' },
      { href: '/dashboard/admin/import', labelKey: 'adminImport' },
      { href: '/dashboard/admin/imports', labelKey: 'importHistory' },
      { href: '/dashboard/admin/data-export', labelKey: 'dataExport' },
      { href: '/dashboard/admin/custom-fields', labelKey: 'customFields' },
      { href: '/dashboard/admin/branding', labelKey: 'branding' },
      { href: '/dashboard/admin/whatsapp-assistant', labelKey: 'ownerAssistant' },
      { href: '/dashboard/admin/api-keys', labelKey: 'apiKeys' },
      { href: '/dashboard/admin/insurance', labelKey: 'insurance' },
      { href: '/dashboard/assemblies', labelKey: 'assemblies' },
      { href: '/dashboard/admin/audit-log', labelKey: 'auditLog' },
    ],
  },
];

export const ADMIN_NAV_ITEMS: AdminNavItem[] = ADMIN_NAV_MODULES.flatMap((navModule) => navModule.items);

export function navHrefsInArea(area: NavStaffArea): string[] {
  return ADMIN_NAV_ITEMS.filter((item) => item.staffArea === area).map((item) => item.href);
}

export function visibleNavModules(allowedHrefs: string[] | null | undefined): AdminNavModule[] {
  if (!allowedHrefs) return ADMIN_NAV_MODULES;
  return ADMIN_NAV_MODULES
    .map((navModule) => ({ ...navModule, items: navModule.items.filter((item) => allowedHrefs.includes(item.href)) }))
    .filter((navModule) => navModule.items.length > 0);
}

function matchesPath(pathname: string, href: string): boolean {
  return pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
}

/** The most specific nav href that contains the current path. */
export function activeNavHref(pathname: string, modules: AdminNavModule[]): string | null {
  let best: string | null = null;
  for (const item of modules.flatMap((navModule) => navModule.items)) {
    if (matchesPath(pathname, item.href) && item.href.length > (best?.length ?? 0)) best = item.href;
  }
  return best;
}
