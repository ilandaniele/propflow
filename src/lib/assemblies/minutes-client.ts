'use client';

import { getAssemblyMinutesSource, saveAssemblyMinutes } from '@/app/actions/assemblies';
import { actionErrorMessage } from '@/lib/errors';
import type { MinutesLabels } from './minutes-document.tsx';

export async function generateAndSaveAssemblyMinutes(assemblyId: string, labels: MinutesLabels): Promise<void> {
  const form = new FormData();
  form.set('assembly_id', assemblyId);
  const source = await getAssemblyMinutesSource({}, form);
  if (source.error || !source.data) throw new Error(source.error ? actionErrorMessage(source.error) : 'Empty response');

  const { renderMinutesPdfBlob } = await import('./minutes-document.tsx');
  const blob = await renderMinutesPdfBlob(source.data, labels);
  form.set('file', new File([blob], 'acta.pdf', { type: 'application/pdf' }));
  const saved = await saveAssemblyMinutes({}, form);
  if (saved.error) throw new Error(actionErrorMessage(saved.error));
}
