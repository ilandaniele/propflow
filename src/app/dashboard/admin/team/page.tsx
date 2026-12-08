import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { listTeam } from '@/lib/team/queries';
import { listPendingInvitations } from '@/lib/team/invitations';
import { Card } from '@/components/ui/Card';
import { TeamRoles } from './TeamRoles';
import { TeamInvitations } from './TeamInvitations';

export default async function TeamPage() {
  let ctx;
  try { ctx = await requireAdmin(); } catch { redirect('/login'); }

  const [members, invitations] = await Promise.all([listTeam(ctx.orgId), listPendingInvitations(ctx.orgId)]);

  return (
    <div className="space-y-6 max-w-3xl">
      <Card padding="md">
        <TeamRoles members={members} selfProfileId={ctx.profile.id} />
      </Card>
      <Card padding="md">
        <TeamInvitations invitations={invitations} />
      </Card>
    </div>
  );
}
