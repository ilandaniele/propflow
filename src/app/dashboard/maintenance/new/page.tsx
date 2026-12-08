import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireStaff } from '@/lib/auth/guards';
import { orgPropertyOptions } from '@/lib/assets/assets';
import { assigneeOptions, unitLocationOptions } from '@/lib/maintenance/queries';
import { CreateIncidentSchema } from '@/lib/schemas/incident';
import { Card } from '@/components/ui/Card';
import { MaintenanceRequestForm } from '@/components/maintenance/MaintenanceRequestForm';

export const metadata: Metadata = { title: 'New maintenance request' };

export default async function NewMaintenanceRequestPage() {
  let ctx;
  try { ctx = await requireStaff('operations', 'write'); } catch { redirect('/dashboard/maintenance'); }

  const t = await getTranslations('maintenance');
  const [properties, units, assignees] = await Promise.all([
    orgPropertyOptions(ctx.orgId),
    unitLocationOptions(ctx.orgId),
    assigneeOptions(ctx.orgId),
  ]);
  const locations = properties.map((property) => ({
    propertyId: property.id,
    propertyName: property.name,
    units: units.filter((unit) => unit.propertyId === property.id),
  }));

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <Link href="/dashboard/maintenance" className="text-sm text-slate-500 hover:underline">{t('back')}</Link>
        <h1 className="text-2xl font-bold text-slate-900 mt-1">{t('newRequest')}</h1>
      </div>
      <Card>
        <MaintenanceRequestForm
          locations={locations}
          assignees={assignees}
          categories={CreateIncidentSchema.shape.category.options}
          priorities={CreateIncidentSchema.shape.priority.unwrap().options}
        />
      </Card>
    </div>
  );
}
