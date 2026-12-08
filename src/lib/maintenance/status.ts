import type { IncidentStatus } from '@/lib/incidents/status-notification';

/** Maintenance orders reuse the incident lifecycle: abierto → en curso → resuelto. */
export const MAINTENANCE_STATUSES = ['pending', 'in_progress', 'solved'] as const satisfies readonly IncidentStatus[];
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];

const TRANSITIONS: Record<MaintenanceStatus, readonly MaintenanceStatus[]> = {
  pending: ['in_progress', 'solved'],
  in_progress: ['pending', 'solved'],
  // A resolved order can only be reopened as "in progress".
  solved: ['in_progress'],
};

export function isMaintenanceStatus(value: string): value is MaintenanceStatus {
  return (MAINTENANCE_STATUSES as readonly string[]).includes(value);
}

export function allowedTransitions(from: string): readonly MaintenanceStatus[] {
  return isMaintenanceStatus(from) ? TRANSITIONS[from] : [];
}

export function canTransition(from: string, to: string): boolean {
  return isMaintenanceStatus(to) && allowedTransitions(from).includes(to);
}

/** Column changes for a status move: resolving stamps resolvedAt, reopening clears it. */
export function transitionPatch(to: MaintenanceStatus, now: Date): { status: MaintenanceStatus; resolvedAt: Date | null; updatedAt: Date } {
  return { status: to, resolvedAt: to === 'solved' ? now : null, updatedAt: now };
}
