'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { getDocumentUrl } from '@/app/actions/documents';
import { Button } from '@/components/ui/Button';

export function PolicyDocumentButton({ documentId }: { documentId: string }) {
  const t = useTranslations('insurance');
  const [opening, startOpening] = useTransition();
  const [failed, setFailed] = useState(false);

  function open() {
    setFailed(false);
    startOpening(async () => {
      const formData = new FormData();
      formData.set('id', documentId);
      const result = await getDocumentUrl({}, formData);
      if (result.data) window.location.assign(result.data.url);
      else setFailed(true);
    });
  }

  return (
    <div>
      <Button type="button" size="sm" variant="secondary" onClick={open} loading={opening}>{t('openDocument')}</Button>
      {failed && <p role="alert" className="text-xs text-red-600">{t('openError')}</p>}
    </div>
  );
}
