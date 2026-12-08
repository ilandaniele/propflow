'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { setMaintenanceStatus } from '@/app/actions/maintenance';
import { actionErrorMessage, type ActionResult } from '@/lib/errors';
import { allowedTransitions } from '@/lib/maintenance/status';
import { Button } from '@/components/ui/Button';

export function MaintenanceStatusControl({ id, status }: { id: string; status: string }) {
  const t = useTranslations('maintenance.moves');
  const [state, formAction, pending] = useActionState<ActionResult | null, FormData>(setMaintenanceStatus, null);

  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {allowedTransitions(status).map((next) => (
        <form key={next} action={formAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="status" value={next} />
          <Button type="submit" size="sm" variant={next === 'solved' ? 'primary' : 'secondary'} disabled={pending}>
            {t(`${status}_${next}`)}
          </Button>
        </form>
      ))}
      {state?.error && <p role="alert" className="w-full text-right text-xs text-red-600">{actionErrorMessage(state.error)}</p>}
    </div>
  );
}
