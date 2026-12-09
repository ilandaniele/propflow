import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { listOrgProperties, loadAssemblies } from '@/lib/assemblies/queries';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { AssemblyHeader } from '@/components/assemblies/AssemblyHeader';
import { CreateAssemblyForm } from './AssemblyForms';

export const metadata: Metadata = { title: 'Asambleas' };

export default async function AdminAssembliesPage() {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }
  const t = await getTranslations('assemblies');
  const [assemblies, properties] = await Promise.all([loadAssemblies(ctx.orgId), listOrgProperties(ctx.orgId)]);

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{t('title')}</h1>
        <p className="text-sm text-slate-500 mt-1">{t('adminSubtitle')}</p>
      </div>

      <Card padding="md">
        <h2 className="text-base font-medium text-slate-800 mb-4">{t('createTitle')}</h2>
        <CreateAssemblyForm properties={properties} />
      </Card>

      {assemblies.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyAdminDesc')} />
      ) : (
        <div className="space-y-4">
          {assemblies.map((assembly) => (
            <Card key={assembly.id} padding="md">
              <div className="flex items-start justify-between gap-3">
                <AssemblyHeader assembly={assembly} />
                <Link href={`/dashboard/assemblies/${assembly.id}`} className="shrink-0 text-sm font-medium text-brand-700 hover:underline">
                  {t('manage')}
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
