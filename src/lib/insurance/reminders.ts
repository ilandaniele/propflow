import { notifyOrgAdmins } from '@/lib/notifications/admin-inbox';
import { listPoliciesDueForNotice, markPoliciesNoticed } from './queries';

const MARK_BATCH_SIZE = 50;
const LISTED_IN_BODY = 5;

type DuePolicy = Awaited<ReturnType<typeof listPoliciesDueForNotice>>[number];

function groupByOrg(rows: DuePolicy[]): Map<string, DuePolicy[]> {
  const groups = new Map<string, DuePolicy[]>();
  for (const row of rows) groups.set(row.orgId, [...(groups.get(row.orgId) ?? []), row]);
  return groups;
}

function noticeBody(rows: DuePolicy[]): string {
  const listed = rows.slice(0, LISTED_IN_BODY)
    .map((row) => `${row.propertyName} (${row.insurer} ${row.policyNumber}, ${row.endDate})`)
    .join('; ');
  const extra = rows.length > LISTED_IN_BODY ? ` and ${rows.length - LISTED_IN_BODY} more` : '';
  return `${listed}${extra}`;
}

export async function notifyExpiringPolicies(today: string): Promise<number> {
  const due = await listPoliciesDueForNotice(today);
  for (const [orgId, rows] of groupByOrg(due)) {
    await notifyOrgAdmins(orgId, {
      type: 'insurance_expiring',
      title: 'Building Insurance Expiring',
      body: noticeBody(rows),
      relatedType: 'insurance_policy',
      relatedId: rows.length === 1 ? rows[0].id : null,
    });
  }
  const ids = due.map((row) => row.id);
  for (let i = 0; i < ids.length; i += MARK_BATCH_SIZE) {
    await markPoliciesNoticed(ids.slice(i, i + MARK_BATCH_SIZE));
  }
  return due.length;
}
