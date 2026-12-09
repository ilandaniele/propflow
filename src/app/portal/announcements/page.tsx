import { redirect } from 'next/navigation';
import { requireTenant } from '@/lib/auth/guards';
import { listTenantAnnouncements } from '@/lib/announcements/queries';
import { findTenantActiveUnit } from '@/lib/visitors/queries';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/EmptyState';
import { Card } from '@/components/ui/Card';
import { formatDate } from '@/lib/format-date';

export default async function PortalAnnouncementsPage() {
  let ctx;
  try { ctx = await requireTenant(); } catch { redirect('/login'); }

  const tenantUnit = await findTenantActiveUnit(ctx.orgId, ctx.userId);
  const list = await listTenantAnnouncements(ctx.orgId, {
    propertyId: tenantUnit?.propertyId ?? null,
    unitId: tenantUnit?.unitId ?? null,
  });

  return (
    <div className="p-4 pb-20 sm:pb-4 space-y-4">
      <h1 className="text-xl font-semibold text-slate-900">Announcements</h1>

      {list.length === 0 ? (
        <EmptyState title="No announcements" description="Announcements from your landlord will appear here." />
      ) : (
        <div className="space-y-3">
          {list.map((ann) => (
            <Card key={ann.id} padding="md" className={ann.important ? 'border-amber-300 bg-amber-50' : undefined}>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-medium text-slate-900">{ann.title}</h2>
                {ann.pinned && <Badge variant="info">Pinned</Badge>}
                {ann.important && <Badge variant="warning">Important</Badge>}
              </div>
              {/* Plain text rendering — no dangerouslySetInnerHTML (IC-E2) */}
              <p className="mt-2 text-sm text-slate-700 whitespace-pre-wrap">{ann.body}</p>
              <p className="mt-2 text-xs text-slate-400">
                {ann.publishedAt ? formatDate(ann.publishedAt) : ''}
                {ann.expiresAt ? ` · Expires ${formatDate(ann.expiresAt)}` : ''}
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
