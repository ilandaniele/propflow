import { asc, eq } from 'drizzle-orm';
import { getTranslations } from 'next-intl/server';
import { db } from '@/lib/db';
import { properties } from '@/lib/db/schema';
import { currentMonth } from '@/lib/finance/month';
import { CommonChargeForm } from './CommonChargeForm';
import { UnitAreaEditor } from './UnitAreaEditor';

export async function CommonChargeSection({ orgId }: { orgId: string }) {
  const t = await getTranslations('commonCharges');
  const propertyOptions = await db
    .select({ id: properties.id, name: properties.name })
    .from(properties)
    .where(eq(properties.orgId, orgId))
    .orderBy(asc(properties.name));

  if (propertyOptions.length === 0) return null;

  return (
    <section aria-labelledby="common-charges-title" className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
      <div>
        <h2 id="common-charges-title" className="text-base font-semibold text-slate-900">{t('title')}</h2>
        <p className="text-sm text-slate-500 mt-1">{t('subtitle')}</p>
      </div>
      <CommonChargeForm properties={propertyOptions} defaultMonth={currentMonth(new Date())} />
      <UnitAreaEditor properties={propertyOptions} />
    </section>
  );
}
