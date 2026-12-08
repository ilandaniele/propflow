import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { AuditLog } from '@/components/activity/AuditLog';
import { resolveAuditFilters, type AuditSearchParams } from '@/lib/activity/filters';
import { listAuditActors, listAuditLog } from '@/lib/activity/queries';

export const metadata: Metadata = { title: 'Audit log' };

const BASE_PATH = '/dashboard/admin/audit-log';

async function requireAdminOrRedirect() {
  try {
    return await requireAdmin();
  } catch (error) {
    redirect(error instanceof Error && error.message === 'FORBIDDEN' ? '/dashboard' : '/login');
  }
}

export default async function AuditLogPage({ searchParams }: { searchParams: Promise<AuditSearchParams> }) {
  const ctx = await requireAdminOrRedirect();
  const t = await getTranslations('activity');
  const params = await searchParams;
  const filters = resolveAuditFilters(params);
  const [data, actors] = await Promise.all([listAuditLog(ctx.orgId, filters), listAuditActors(ctx.orgId)]);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t('audit.title')}</h1>
        <p className="text-sm text-slate-500 mt-1">{t('audit.subtitle')}</p>
      </div>
      <AuditLog basePath={BASE_PATH} data={data} actors={actors} filters={filters} from={params.from} to={params.to} />
    </div>
  );
}
