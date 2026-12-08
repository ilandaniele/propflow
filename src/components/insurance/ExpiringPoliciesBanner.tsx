import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { countExpiringPolicies } from '@/lib/insurance/queries';
import { limaToday } from '@/lib/document-expirations/status';

export async function ExpiringPoliciesBanner({ orgId }: { orgId: string }) {
  const { expired, soon } = await countExpiringPolicies(orgId, limaToday());
  if (expired + soon === 0) return null;
  const t = await getTranslations('insurance.banner');

  return (
    <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-5 py-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2">
      <p>{t('summary', { expired, soon })}</p>
      <Link href="/dashboard/admin/insurance" className="font-medium underline">{t('review')}</Link>
    </div>
  );
}
