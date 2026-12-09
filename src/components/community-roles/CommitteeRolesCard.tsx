import { getTranslations } from 'next-intl/server';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { listOrgProperties } from '@/lib/assemblies/queries';
import { listTenantCommitteeRoles } from '@/lib/community-roles/queries';
import { GrantCommitteeForm, RevokeCommitteeButton } from './CommitteeRoleForms';

export async function CommitteeRolesCard({ orgId, tenantId }: { orgId: string; tenantId: string }) {
  const [t, roles, properties] = await Promise.all([
    getTranslations('communityRoles.admin'),
    listTenantCommitteeRoles(orgId, tenantId),
    listOrgProperties(orgId),
  ]);
  const held = new Set(roles.map((role) => role.id));
  const available = properties.filter((property) => !held.has(property.id));

  return (
    <Card>
      <CardHeader><CardTitle>{t('title')}</CardTitle></CardHeader>
      <p className="text-sm text-slate-500">{t('description')}</p>
      {roles.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">{t('empty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {roles.map((role) => (
            <li key={role.id} className="flex items-center justify-between py-2 text-sm text-slate-700">
              {role.name}
              <RevokeCommitteeButton tenantId={tenantId} propertyId={role.id} />
            </li>
          ))}
        </ul>
      )}
      {available.length > 0 && <div className="mt-3"><GrantCommitteeForm tenantId={tenantId} properties={available} /></div>}
    </Card>
  );
}
