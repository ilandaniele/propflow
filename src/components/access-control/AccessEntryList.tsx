import { getTranslations } from 'next-intl/server';
import { Badge } from '@/components/ui/Badge';
import { formatDateTime } from '@/lib/format-date';
import type { listAccessEntries } from '@/lib/access-control/queries';
import { reasonMessageKey } from '@/lib/access-control/evaluate';

type Entry = Awaited<ReturnType<typeof listAccessEntries>>[number];

export async function AccessEntryList({ entries, showResident }: { entries: Entry[]; showResident: boolean }) {
  const t = await getTranslations('accessControl');
  if (entries.length === 0) return <p className="text-sm text-slate-500">{t('emptyLog')}</p>;

  return (
    <ul className="divide-y divide-slate-100">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between gap-3 py-2 text-sm">
          <div>
            {showResident && (
              <p className="font-medium text-slate-900">{[entry.tenantName, entry.unitLabel].filter(Boolean).join(' · ') || t('unknownResident')}</p>
            )}
            <p className="text-slate-500">{formatDateTime(entry.createdAt)}</p>
          </div>
          <div className="text-right">
            <Badge variant={entry.result === 'granted' ? 'success' : 'danger'}>{t(entry.result === 'granted' ? 'granted' : 'denied')}</Badge>
            {entry.reason && <p className="mt-1 text-xs text-slate-500">{t(reasonMessageKey(entry.reason))}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
