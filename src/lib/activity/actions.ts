export const ACTIVITY_MODULES = [
  'payments',
  'charges',
  'statements',
  'settings',
  'community',
  'expenses',
  'incidents',
  'operations',
] as const;

export type ActivityModule = (typeof ACTIVITY_MODULES)[number];

const ACTION_MODULE = {
  announcement_published: 'community',
  expense_recorded: 'expenses',
  incident_resolved: 'incidents',
  cleaning_scheduled: 'operations',
  unit_transferred: 'operations',
  tenant_developer_updated: 'operations',
  payment_created: 'payments',
  payment_approved: 'payments',
  payment_rejected: 'payments',
  payments_imported: 'payments',
  charge_created: 'charges',
  unit_areas_updated: 'charges',
  late_fee_waived: 'charges',
  statements_generated: 'statements',
  statement_sent: 'statements',
  statement_status_changed: 'statements',
  late_fee_settings_updated: 'settings',
  charge_concept_created: 'settings',
  charge_concept_updated: 'settings',
  staff_role_changed: 'settings',
  api_key_created: 'settings',
  api_key_revoked: 'settings',
  committee_role_granted: 'settings',
  committee_role_revoked: 'settings',
  branding_updated: 'settings',
} as const satisfies Record<string, ActivityModule>;

export type ActivityAction = keyof typeof ACTION_MODULE;

export const ACTIVITY_ACTIONS = Object.keys(ACTION_MODULE) as ActivityAction[];

/**
 * Actions tenants see in the portal feed; everything else is admin-only audit.
 * expense_recorded stays out: its summary is the free-text expense description, visible org-wide.
 * The remaining summaries carry no unit or tenant: announcements only for audience 'all', cleanings only
 * without a unit, incident resolutions none.
 */
export const FEED_ACTIONS = [
  'announcement_published',
  'incident_resolved',
  'cleaning_scheduled',
] as const satisfies readonly ActivityAction[];

export type FeedAction = (typeof FEED_ACTIONS)[number];

export function moduleOf(action: ActivityAction): ActivityModule {
  return ACTION_MODULE[action];
}

export function isActivityAction(value: string): value is ActivityAction {
  return Object.hasOwn(ACTION_MODULE, value);
}

export function isActivityModule(value: unknown): value is ActivityModule {
  return typeof value === 'string' && (ACTIVITY_MODULES as readonly string[]).includes(value);
}
