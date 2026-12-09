import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/guards';
import { loadAssembly } from '@/lib/assemblies/queries';
import { formatWeight } from '@/lib/assemblies/tally';
import { Card } from '@/components/ui/Card';
import { AssemblyHeader } from '@/components/assemblies/AssemblyHeader';
import { AgendaResults } from '@/components/assemblies/AgendaResults';
import { AssemblyStatusForm, AttendanceToggle, CoefficientsForm, GenerateMinutesButton } from '../AssemblyForms';

export const metadata: Metadata = { title: 'Asamblea' };

export default async function AdminAssemblyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }
  const { id } = await params;
  if (!z.string().guid().safeParse(id).success) notFound();

  const t = await getTranslations('assemblies');
  const assembly = await loadAssembly(ctx.orgId, id);
  if (!assembly) notFound();
  const editable = assembly.status !== 'closed';

  return (
    <div className="p-6 space-y-6">
      <Link href="/dashboard/assemblies" className="text-sm text-slate-500 hover:underline">{t('back')}</Link>

      <Card padding="md">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <AssemblyHeader assembly={assembly} />
          <div className="flex flex-wrap gap-2">
            {assembly.status === 'scheduled' && <AssemblyStatusForm assemblyId={assembly.id} status="open" />}
            {assembly.status === 'open' && <AssemblyStatusForm assemblyId={assembly.id} status="closed" />}
            {assembly.status === 'closed' && !assembly.minutesDocumentId && <GenerateMinutesButton assemblyId={assembly.id} />}
            {assembly.minutesDocumentId && (
              <Link href="/dashboard/documents" className="text-sm font-medium text-brand-700 hover:underline">{t('viewMinutes')}</Link>
            )}
          </div>
        </div>
      </Card>

      <Card padding="md">
        <h2 className="text-base font-medium text-slate-800 mb-3">{t('agenda')}</h2>
        <div className="space-y-5">
          {assembly.agenda.map((item, index) => <AgendaResults key={item.id} item={item} index={index} />)}
        </div>
      </Card>

      <Card padding="md">
        <h2 className="text-base font-medium text-slate-800 mb-3">{t('attendance')}</h2>
        {assembly.units.length === 0 ? (
          <p className="text-sm text-slate-500">{t('noUnits')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-500 border-b border-slate-200">
                <th className="py-2 font-medium">{t('unit')}</th>
                <th className="py-2 font-medium">{t('weight')}</th>
                <th className="py-2 font-medium">{t('attendance')}</th>
                {editable && <th className="py-2" />}
              </tr>
            </thead>
            <tbody>
              {assembly.units.map((unit) => (
                <tr key={unit.id} className="border-b border-slate-100">
                  <td className="py-2 text-slate-900">{unit.label}</td>
                  <td className="py-2 tabular-nums text-slate-600">{formatWeight(unit.weight)}</td>
                  <td className="py-2">{unit.present ? t('present') : t('absent')}</td>
                  {editable && (
                    <td className="py-2 text-right">
                      <AttendanceToggle assemblyId={assembly.id} unitId={unit.id} present={unit.present} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {editable && assembly.units.length > 0 && (
        <Card padding="md">
          <h2 className="text-base font-medium text-slate-800">{t('coefficientsTitle')}</h2>
          <p className="text-sm text-slate-500 mt-1 mb-3">{t('coefficientsHint')}</p>
          <CoefficientsForm propertyId={assembly.propertyId} units={assembly.units} />
        </Card>
      )}
    </div>
  );
}
