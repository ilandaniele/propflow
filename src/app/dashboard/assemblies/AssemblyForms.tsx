'use client';

import { useActionState, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { changeAssemblyStatus, createAssembly, recordAttendance, updateUnitCoefficients } from '@/app/actions/assemblies';
import { Button } from '@/components/ui/Button';
import { Input, Select, Textarea } from '@/components/ui/Input';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { generateAndSaveAssemblyMinutes } from '@/lib/assemblies/minutes-client';
import { MAX_AGENDA_ITEMS } from '@/lib/assemblies/schemas';

function SubmitButton({ label, variant = 'primary' }: { label: string; variant?: 'primary' | 'secondary' | 'ghost' }) {
  const { pending } = useFormStatus();
  return <Button type="submit" size="sm" variant={variant} disabled={pending}>{label}</Button>;
}

function FormError({ state }: { state: ActionResult }) {
  return state.error ? <p className="text-sm text-red-600" role="alert">{actionErrorMessage(state.error)}</p> : null;
}

export function CreateAssemblyForm({ properties }: { properties: { id: string; name: string }[] }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(createAssembly, {});

  return (
    <form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label={t('propertyLabel')} id="assembly-property" name="property_id" required defaultValue="">
          <option value="" disabled>{t('propertyPlaceholder')}</option>
          {properties.map((property) => <option key={property.id} value={property.id}>{property.name}</option>)}
        </Select>
        <Input label={t('titleLabel')} id="assembly-title" name="title" required minLength={3} maxLength={200} placeholder={t('titlePlaceholder')} />
        <Input label={t('scheduledAtLabel')} id="assembly-scheduled-at" name="scheduled_at" type="datetime-local" required />
        <Input label={t('quorumPercentLabel')} id="assembly-quorum" name="quorum_percent" type="number" min={1} max={100} defaultValue={50} required />
      </div>
      <Input label={t('meetingUrlLabel')} id="assembly-meeting-url" name="meeting_url" type="url" maxLength={500} placeholder="https://meet.google.com/..." hint={t('meetingUrlHint')} />
      <Textarea label={t('agendaLabel')} id="assembly-agenda" name="agenda" required rows={4} placeholder={t('agendaPlaceholder')} hint={t('agendaHint', { max: MAX_AGENDA_ITEMS })} />
      <SubmitButton label={t('create')} />
      <FormError state={state} />
    </form>
  );
}

export function AssemblyStatusForm({ assemblyId, status }: { assemblyId: string; status: 'open' | 'closed' }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(changeAssemblyStatus, {});

  return (
    <form action={action} className="space-y-1">
      <input type="hidden" name="assembly_id" value={assemblyId} />
      <input type="hidden" name="status" value={status} />
      <SubmitButton label={status === 'open' ? t('openVoting') : t('closeAssembly')} variant={status === 'open' ? 'primary' : 'secondary'} />
      <FormError state={state} />
    </form>
  );
}

export function AttendanceToggle({ assemblyId, unitId, present }: { assemblyId: string; unitId: string; present: boolean }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(recordAttendance, {});

  return (
    <form action={action}>
      <input type="hidden" name="assembly_id" value={assemblyId} />
      <input type="hidden" name="unit_id" value={unitId} />
      <input type="hidden" name="present" value={present ? 'false' : 'true'} />
      <SubmitButton label={present ? t('markAbsent') : t('markPresent')} variant="ghost" />
      <FormError state={state} />
    </form>
  );
}

export function CoefficientsForm({ propertyId, units }: { propertyId: string; units: { id: string; label: string; coefficient: string | null }[] }) {
  const t = useTranslations('assemblies');
  const [state, action] = useActionState<ActionResult, FormData>(updateUnitCoefficients, {});

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="property_id" value={propertyId} />
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        {units.map((unit) => (
          <Input
            key={unit.id}
            label={unit.label}
            id={`coefficient-${unit.id}`}
            name={`coefficient:${unit.id}`}
            inputMode="decimal"
            pattern="\d{1,6}(\.\d{1,6})?"
            defaultValue={unit.coefficient ?? ''}
            placeholder="0.0000"
          />
        ))}
      </div>
      <SubmitButton label={t('saveCoefficients')} variant="secondary" />
      <FormError state={state} />
    </form>
  );
}

export function GenerateMinutesButton({ assemblyId }: { assemblyId: string }) {
  const t = useTranslations('assemblies');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const generate = () => {
    setError(null);
    startTransition(async () => {
      try {
        await generateAndSaveAssemblyMinutes(assemblyId, {
          title: t('minutesTitle'),
          property: t('propertyLabel'),
          scheduledAt: t('scheduledAtLabel'),
          closedAt: t('closedAtLabel'),
          meetingUrl: t('meetingUrlLabel'),
          quorum: t('quorum'),
          quorumReached: t('quorumReached'),
          quorumNotReached: t('quorumNotReached'),
          attendance: t('attendance'),
          unit: t('unit'),
          weight: t('weight'),
          present: t('present'),
          absent: t('absent'),
          agenda: t('agenda'),
          approved: t('approved'),
          rejected: t('rejected'),
          unitsVoted: t('unitsVotedLabel'),
          choices: { yes: t('choiceYes'), no: t('choiceNo'), abstain: t('choiceAbstain') },
        });
        router.refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : t('minutesError'));
      }
    });
  };

  return (
    <div className="space-y-1">
      <Button type="button" size="sm" onClick={generate} disabled={pending}>
        {pending ? t('generatingMinutes') : t('generateMinutes')}
      </Button>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}
