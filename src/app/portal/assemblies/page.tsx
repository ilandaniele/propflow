import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireTenant } from '@/lib/auth/guards';
import { loadAssemblies, residentUnits } from '@/lib/assemblies/queries';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { AssemblyHeader } from '@/components/assemblies/AssemblyHeader';
import { AgendaResults } from '@/components/assemblies/AgendaResults';
import { AgendaVoteForm, CheckInForm } from './AssemblyResidentForms';

export default async function PortalAssembliesPage() {
  let ctx;
  try { ctx = await requireTenant(); } catch { redirect('/login'); }
  const t = await getTranslations('assemblies');
  const myUnits = await residentUnits(ctx.orgId, ctx.userId);
  const assemblies = await loadAssemblies(ctx.orgId, { propertyIds: [...new Set(myUnits.map((unit) => unit.propertyId))] });

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">{t('title')}</h1>

      {assemblies.length === 0 ? (
        <EmptyState title={t('emptyTitle')} description={t('emptyPortalDesc')} />
      ) : (
        <div className="space-y-3">
          {assemblies.map((assembly) => {
            const unitsHere = myUnits.filter((unit) => unit.propertyId === assembly.propertyId);
            return (
              <Card key={assembly.id} padding="md">
                <AssemblyHeader assembly={assembly} />
                {unitsHere.map((unit) => {
                  const present = assembly.units.some((entry) => entry.id === unit.id && entry.present);
                  return (
                    <div key={unit.id} className="mt-4 space-y-4 border-t border-slate-100 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium text-slate-800">{t('yourUnit', { unit: unit.label })}</p>
                        {present ? (
                          <span className="text-xs text-emerald-700">{t('checkedIn')}</span>
                        ) : (
                          assembly.status !== 'closed' && <CheckInForm assemblyId={assembly.id} unitId={unit.id} />
                        )}
                      </div>
                      {assembly.agenda.map((item, index) =>
                        assembly.status === 'open' && !item.votesByUnit[unit.id] ? (
                          <AgendaVoteForm key={item.id} assemblyId={assembly.id} agendaItemId={item.id} unitId={unit.id} title={`${index + 1}. ${item.title}`} />
                        ) : (
                          <AgendaResults key={item.id} item={item} index={index} highlightUnitId={unit.id} />
                        ),
                      )}
                    </div>
                  );
                })}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
