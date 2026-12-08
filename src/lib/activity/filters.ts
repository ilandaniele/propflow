import { isActivityModule, type ActivityModule } from './actions';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAGE = 1000;

export const AUDIT_PAGE_SIZE = 50;

export type ActivityRange = { from?: Date; to?: Date };

export type AuditSearchParams = { actor?: string; module?: string; from?: string; to?: string; page?: string };

export type AuditFilters = {
  actorId?: string;
  module?: ActivityModule;
  range: ActivityRange;
  page: number;
};

function parseDay(value: string | undefined): Date | undefined {
  if (!value || !ISO_DATE.test(value)) return undefined;
  const day = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(day.getTime()) ? undefined : day;
}

export function resolveActivityRange(params: { from?: string; to?: string }): ActivityRange {
  const from = parseDay(params.from);
  const toDay = parseDay(params.to);
  return { from, to: toDay ? new Date(toDay.getTime() + DAY_MS) : undefined };
}

function parsePage(value: string | undefined): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? Math.min(page, MAX_PAGE) : 1;
}

export function resolveAuditFilters(params: AuditSearchParams): AuditFilters {
  return {
    actorId: params.actor && UUID.test(params.actor) ? params.actor : undefined,
    module: isActivityModule(params.module) ? params.module : undefined,
    range: resolveActivityRange(params),
    page: parsePage(params.page),
  };
}
