'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import {
  BULK_IMPORT_MAX_BYTES,
  BULK_IMPORT_MAX_ROWS,
  type BulkImportEntity,
  type ImportSummary,
  type PlannedRow,
} from '@/lib/bulk-import/types';
import { ImportErrorList } from './ImportErrorList';
import { ImportSummaryCounts } from './ImportSummaryCounts';

type Step = 'upload' | 'preview' | 'done';

interface ImportResponse {
  rows: PlannedRow[];
  summary: ImportSummary;
}

interface ApiError {
  code: string;
  columns?: string[];
}

async function postCsv(url: string, file: File): Promise<ImportResponse | ApiError> {
  const body = new FormData();
  body.append('file', file);
  try {
    const response = await fetch(url, { method: 'POST', body });
    const json = await response.json();
    return response.ok ? json : (json.error ?? { code: 'GENERIC' });
  } catch {
    return { code: 'GENERIC' };
  }
}

const KNOWN_ERRORS = ['MISSING_FILE', 'FILE_TOO_LARGE', 'EMPTY', 'TOO_MANY_ROWS', 'MISSING_COLUMNS', 'RATE_LIMITED'];

export function BulkImportModal({ entity, onClose }: { entity: BulkImportEntity; onClose: () => void }) {
  const t = useTranslations('bulkImport');
  const router = useRouter();
  const titleId = useId();
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [result, setResult] = useState<ImportResponse | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  async function send(url: string, nextStep: Step) {
    if (!file) return;
    if (file.size > BULK_IMPORT_MAX_BYTES) { setError({ code: 'FILE_TOO_LARGE' }); return; }
    setBusy(true);
    setError(null);
    const response = await postCsv(url, file);
    setBusy(false);
    if ('code' in response) { setError(response); return; }
    setResult(response);
    setStep(nextStep);
    if (nextStep === 'done') router.refresh();
  }

  const errorMessage = error && (KNOWN_ERRORS.includes(error.code)
    ? t(`error.${error.code}`, { columns: error.columns?.join(', ') ?? '' })
    : t('error.GENERIC'));
  const importable = result ? result.summary.created + result.summary.updated : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={busy ? undefined : onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="mx-4 flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl bg-white shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="border-b border-slate-200 px-6 py-4">
          <h2 id={titleId} className="text-lg font-semibold text-slate-900">
            {t('title', { entity: t(`entities.${entity}`) })}
          </h2>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {step === 'upload' && (
            <>
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t('excelHint')}</p>
              <p className="text-sm text-slate-600">
                {t('limits', { rows: BULK_IMPORT_MAX_ROWS, mb: BULK_IMPORT_MAX_BYTES / (1024 * 1024) })}
              </p>
              <input
                type="file"
                accept=".csv,text/csv"
                aria-label={t('chooseFile')}
                onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); }}
                className="block w-full text-sm text-slate-700 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200"
              />
            </>
          )}

          {step === 'preview' && result && (
            <>
              <p className="text-sm text-slate-600">{t('previewIntro')}</p>
              <ImportSummaryCounts summary={result.summary} />
              {importable === 0 && <p className="text-sm text-slate-600">{t('nothingToImport')}</p>}
              <ImportErrorList rows={result.rows} />
            </>
          )}

          {step === 'done' && result && (
            <>
              <p className="text-sm font-medium text-slate-900">{t('doneTitle')}</p>
              <ImportSummaryCounts summary={result.summary} />
              <ImportErrorList rows={result.rows} />
            </>
          )}

          {errorMessage && <p role="alert" className="text-sm text-red-600">{errorMessage}</p>}
        </div>

        <footer className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          {step === 'upload' && (
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy}>{t('cancel')}</Button>
              <Button onClick={() => send(`/api/admin/bulk-import/${entity}/check`, 'preview')} disabled={!file} loading={busy}>
                {t('validate')}
              </Button>
            </>
          )}
          {step === 'preview' && (
            <>
              <Button variant="ghost" onClick={() => { setStep('upload'); setResult(null); }} disabled={busy}>{t('back')}</Button>
              <Button onClick={() => send(`/api/admin/bulk-import/${entity}`, 'done')} disabled={importable === 0} loading={busy}>
                {t('confirm', { count: importable })}
              </Button>
            </>
          )}
          {step === 'done' && <Button onClick={onClose}>{t('close')}</Button>}
        </footer>
      </div>
    </div>
  );
}
