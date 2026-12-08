import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { requireStaff } from '@/lib/auth/guards';
import { db } from '@/lib/db';
import { incidents, incidentSchedules, profiles } from '@/lib/db/schema';
import { eq, desc } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { getTranslations } from 'next-intl/server';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { StatusPill, PriorityPill } from '@/components/ui/Badge';
import { PriorityLegend } from '@/components/incidents/PriorityLegend';
import { ScheduleBadge } from '@/components/incidents/ScheduleBadge';
import { scheduleState } from '@/lib/incidents/schedule-math';
import { SlaBadge } from '@/components/incidents/SlaBadge';
import { formatDate } from '@/lib/format-date';

export const metadata: Metadata = { title: 'Incidents' };

const assignees = alias(profiles, 'assignees');

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  let ctx;
  try { ctx = await requireStaff('operations', 'read'); } catch { redirect('/login'); }

  const t = await getTranslations('incidents');

  const list = await db
    .select({
      id:         incidents.id,
      title:      incidents.title,
      category:   incidents.category,
      priority:   incidents.priority,
      status:     incidents.status,
      cost:       incidents.cost,
      createdAt:  incidents.createdAt,
      resolvedAt: incidents.resolvedAt,
      creatorName: profiles.fullName,
      assigneeName: assignees.fullName,
      estimatedOn: incidentSchedules.estimatedOn,
    })
    .from(incidents)
    .leftJoin(profiles, eq(profiles.id, incidents.createdBy))
    .leftJoin(assignees, eq(assignees.id, incidents.assignedTo))
    .leftJoin(incidentSchedules, eq(incidentSchedules.incidentId, incidents.id))
    .where(eq(incidents.orgId, ctx.orgId))
    .orderBy(desc(incidents.createdAt));
  // No .limit(): KPI totals (cost, open/solved counts, by-month) cover all rows.
  // The card list is sliced to 200 below for DOM size.

  // Cost analytics
  const withCost   = list.filter((i) => i.cost != null && Number(i.cost) > 0);
  const totalCost  = withCost.reduce((s, i) => s + Number(i.cost), 0);
  const costByCategory: Record<string, number> = {};
  for (const i of withCost) {
    costByCategory[i.category] = (costByCategory[i.category] ?? 0) + Number(i.cost);
  }
  const openCount   = list.filter((i) => i.status !== 'solved').length;
  const solvedCount = list.filter((i) => i.status === 'solved').length;
  const today = new Date().toISOString().slice(0, 10);
  const withSchedule = list.map((i) => ({ ...i, schedule: scheduleState(i.status, i.estimatedOn, today) }));
  const overdueCount = withSchedule.filter((i) => i.schedule === 'overdue').length;
  const showOverdue = (await searchParams).view === 'overdue';
  const visible = showOverdue ? withSchedule.filter((i) => i.schedule === 'overdue') : withSchedule;

  // Monthly cost trend (last 6 months)
  const incNow = new Date();
  const incLast6: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(incNow.getFullYear(), incNow.getMonth() - i, 1);
    incLast6.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const costByMonth: Record<string, number> = {};
  for (const inc of withCost) {
    const key = String(inc.createdAt).slice(0, 7);
    costByMonth[key] = (costByMonth[key] ?? 0) + Number(inc.cost);
  }
  const maxCostMonth = Math.max(1, ...incLast6.map((k) => costByMonth[k] ?? 0));

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('title')}</h1>
          <p className="text-sm text-slate-500 mt-1">{list.length} total · {openCount} {t('list.open')} · {solvedCount} {t('list.solved')} · {overdueCount} {t('schedule.overdueCount')}</p>
        </div>
        <Link
          href={showOverdue ? '/dashboard/incidents' : '/dashboard/incidents?view=overdue'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
        >
          {showOverdue ? t('schedule.showAll') : t('schedule.showOverdue')}
        </Link>
        <Link href="/dashboard/incidents/stats" className="text-sm text-brand-600 hover:underline">{t('statsLink')}</Link>
      </div>

      {/* Cost KPI tiles */}
      {withCost.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{t('kpi.totalCost')}</p>
            <p className="text-xl font-bold text-slate-900">S/ {totalCost.toLocaleString('es-PE', { minimumFractionDigits: 2 })}</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{t('kpi.avgCost')}</p>
            <p className="text-xl font-bold text-slate-900">S/ {(totalCost / withCost.length).toLocaleString('es-PE', { minimumFractionDigits: 2 })}</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{t('kpi.openRate')}</p>
            <p className="text-xl font-bold text-slate-900">{list.length > 0 ? Math.round((openCount / list.length) * 100) : 0}%</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{t('kpi.withCost')}</p>
            <p className="text-xl font-bold text-slate-900">{withCost.length}</p>
          </div>
        </div>
      )}

      {/* Cost by category */}
      {Object.keys(costByCategory).length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">{t('kpi.costByCategory')}</h2>
          <div className="space-y-2">
            {Object.entries(costByCategory)
              .sort(([, a], [, b]) => b - a)
              .map(([cat, cost]) => {
                const pct = totalCost > 0 ? Math.round((cost / totalCost) * 100) : 0;
                return (
                  <div key={cat} className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 capitalize w-24 shrink-0">{cat}</span>
                    <div className="flex-1 bg-slate-100 rounded-full h-2">
                      <div className="bg-brand-500 h-2 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-xs font-semibold text-slate-700 w-28 text-right">
                      S/ {cost.toLocaleString('es-PE', { minimumFractionDigits: 2 })} ({pct}%)
                    </span>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Monthly cost trend */}
      {incLast6.some((k) => costByMonth[k] > 0) && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">{t('kpi.costTrend')}</h2>
          <div className="flex items-end gap-1 h-20">
            {incLast6.map((k) => {
              const amount = costByMonth[k] ?? 0;
              const heightPct = Math.round((amount / maxCostMonth) * 100);
              return (
                <div key={k} className="flex-1 flex flex-col items-center gap-1">
                  <div className="w-full flex items-end justify-center" style={{ height: '48px' }}>
                    <div
                      title={`${k}: S/ ${amount.toLocaleString('es-PE', { minimumFractionDigits: 2 })}`}
                      style={{ height: `${heightPct}%`, minHeight: amount > 0 ? '4px' : '0' }}
                      className="w-full rounded-t-sm bg-amber-400"
                    />
                  </div>
                  <p className="text-xs text-slate-400">{k.slice(5)}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <PriorityLegend />

      {visible.length === 0 ? (
        <Card>
          <EmptyState title={t('list.emptyTitle')} description={t('list.emptyDesc')} />
        </Card>
      ) : (
        <div className="space-y-2">
          {visible.slice(0, 200).map((incident) => (
            <Link key={incident.id} href={`/dashboard/incidents/${incident.id}`} className="block">
              <div className="bg-white rounded-xl border border-slate-200 px-5 py-4 hover:border-brand-300 hover:shadow-md transition-all duration-150 flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <PriorityPill priority={incident.priority} />
                    <span className="text-xs text-slate-400 capitalize">{incident.category}</span>
                    {incident.cost != null && Number(incident.cost) > 0 && (
                      <span className="text-xs font-semibold text-amber-600">
                        S/ {Number(incident.cost).toLocaleString('es-PE', { minimumFractionDigits: 2 })}
                      </span>
                    )}
                  </div>
                  <p className="font-medium text-slate-900 text-sm truncate">{incident.title}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {incident.creatorName ?? t('list.unknown')} · {formatDate(incident.createdAt)}
                    {incident.estimatedOn && ` · ${t('schedule.estimated')} ${formatDate(incident.estimatedOn)}`}
                    {` · ${t('schedule.responsible')} ${incident.assigneeName ?? t('schedule.unassigned')}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <ScheduleBadge state={incident.schedule} />
                  <StatusPill status={incident.status} />
                  <SlaBadge incident={incident} onlyBreached />
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
