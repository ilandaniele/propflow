'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';

export interface FormDialogProps {
  title: string;
  triggerLabel?: string;
  children: ReactNode;
}

export function FormDialog({ title, triggerLabel, children }: FormDialogProps) {
  const t = useTranslations('common');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function handleDialogClick(e: React.MouseEvent<HTMLDialogElement>) {
    const rect = dialogRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) setOpen(false);
  }

  function handleCancel(e: React.SyntheticEvent<HTMLDialogElement>) {
    e.preventDefault();
    setOpen(false);
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}>{triggerLabel ?? t('add')}</Button>
      <dialog
        ref={dialogRef}
        aria-label={title}
        onClick={handleDialogClick}
        onCancel={handleCancel}
        className="rounded-2xl border border-slate-200 shadow-xl p-0 backdrop:bg-slate-900/40 w-full max-w-2xl"
      >
        <div className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t('close')}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            >
              ✕
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
