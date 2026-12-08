'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import type { BulkImportEntity } from '@/lib/bulk-import/types';
import { BulkImportModal } from './BulkImportModal';

const LINK_CLASS =
  'inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50';

export function BulkImportButtons({ entity }: { entity: BulkImportEntity }) {
  const t = useTranslations('bulkImport');
  const [open, setOpen] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <a href={`/api/admin/bulk-import/${entity}/template`} className={LINK_CLASS} download>
        {t('downloadTemplate')}
      </a>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        {t('importCsv')}
      </Button>
      {open && <BulkImportModal entity={entity} onClose={() => setOpen(false)} />}
    </div>
  );
}
