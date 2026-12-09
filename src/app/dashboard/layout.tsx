import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { getCachedUser, getProfileFast, getOrgNameFast, staffRoleOf } from '@/lib/auth/guards';
import { navHrefsFor } from '@/lib/auth/permissions';
import { getOrgBranding } from '@/lib/branding/org-branding';
import { AdminShellClient } from '@/components/shell/AdminShellClient';
import { CommunitySwitcher } from '@/components/communities/CommunitySwitcher';
import { listUserCommunities } from '@/lib/memberships/queries';
import type { Locale } from '@/i18n/config';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  // Validate NextAuth session and fetch profile for layout rendering.
  const user = await getCachedUser();
  if (!user) {
    redirect('/login');
  }

  const profile = await getProfileFast(user.id);

  if (!profile || profile.role !== 'admin') {
    redirect('/login');
  }

  // getOrgNameFast is backed by unstable_cache (300 s TTL) — the org name rarely
  // changes; tagging with 'org-{orgId}' allows targeted invalidation when needed.
  const [orgName, communities, branding] = await Promise.all([
    getOrgNameFast(profile.org_id),
    listUserCommunities(user.id),
    getOrgBranding(profile.org_id),
  ]);

  // getLocale() reads the locale from the next-intl cookie/config — no DB round-trip.
  // This is the single source of truth for the active locale in server components.
  const currentLocale = (await getLocale()) as Locale;

  return (
    <AdminShellClient
      orgName={orgName ?? undefined}
      logoUrl={branding.logoUrl}
      allowedHrefs={navHrefsFor(staffRoleOf(profile))}
      communitySwitcher={<CommunitySwitcher communities={communities} activeOrgId={profile.org_id} />}
      userName={profile.full_name}
      currentLocale={currentLocale}
    >
      {children}
    </AdminShellClient>
  );
}
