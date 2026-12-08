'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { useTranslations } from 'next-intl';
import { checkInToAssembly, voteOnAgendaItem } from '@/app/actions/assemblies';
import { Button } from '@/components/ui/Button';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { VOTE_CHOICES } from '@/lib/assemblies/tally';

function SubmitButton({ label, variant = 'primary' }: { label: string; variant?: 'primary' | 'secondary' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="sm" variant={variant} disabled={pending}>{label}</Button>;
}

function FormError({ state }: { state: ActionResult }) {
  return state.error ? <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p> : null;
}

export function CheckInForm({ assemblyId, unitId }: { assemblyId: string; unitId: string }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(checkInToAssembly, {});

  return (
    <form action={action}>
      <input type="hidden" name="assembly_id" value={assemblyId} />
      <input type="hidden" name="unit_id" value={unitId} />
      <SubmitButton label={t('checkIn')} variant="secondary" />
      <FormError state={state} />
    </form>
  );
}

export function AgendaVoteForm({ assemblyId, agendaItemId, unitId, title }: { assemblyId: string; agendaItemId: string; unitId: string; title: string }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(voteOnAgendaItem, {});
  const choiceLabels = { yes: t('choiceYes'), no: t('choiceNo'), abstain: t('choiceAbstain') };

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="assembly_id" value={assemblyId} />
      <input type="hidden" name="agenda_item_id" value={agendaItemId} />
      <input type="hidden" name="unit_id" value={unitId} />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-slate-900">{title}</legend>
        <div className="flex flex-wrap gap-2">
          {VOTE_CHOICES.map((choice) => (
            <label key={choice} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50">
              <input type="radio" name="choice" value={choice} required className="accent-brand-600" />
              {choiceLabels[choice]}
            </label>
          ))}
        </div>
      </fieldset>
      <SubmitButton label={t('vote')} />
      <FormError state={state} />
    </form>
  );
}
