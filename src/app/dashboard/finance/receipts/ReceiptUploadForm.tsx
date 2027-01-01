'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { uploadReceipt } from '@/app/actions/finance';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

type UploadResult = Awaited<ReturnType<typeof uploadReceipt>>;

const ACCEPT = 'image/jpeg,image/png,image/webp';

export function ReceiptUploadForm() {
  const t = useTranslations('ocrReceiptsClient');
  const [result, action, pending] = useActionState(
    async (_prev: UploadResult, formData: FormData) => uploadReceipt({}, formData),
    {},
  );

  return (
    <form action={action} className="flex flex-wrap items-end gap-3 text-sm">
      <Input name="file" id="receipt-file" type="file" accept={ACCEPT} required label={t('fileLabel')} hint={t('fileHint')} />
      <Button type="submit" loading={pending}>{t('upload')}</Button>
      {result.error && <p role="alert" className="text-red-600">{t('uploadFailed')}</p>}
      {result.data && !pending && <p role="status" className="text-green-700">{t('uploaded')}</p>}
    </form>
  );
}
