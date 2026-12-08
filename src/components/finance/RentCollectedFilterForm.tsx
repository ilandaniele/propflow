import { getTranslations } from 'next-intl/server';
import type { OrgProperty, RentCollectedFilter } from '@/lib/dashboard/rent-collected';

const FIELD_CLASS = 'rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900';

/** GET form: submitting reloads the current page with `?month=YYYY-MM&property=<id>`. */
export async function RentCollectedFilterForm({ filter, properties, keepDetail }: { filter: RentCollectedFilter; properties: OrgProperty[]; keepDetail: boolean }) {
  const t = await getTranslations('rentCollected');
  return (
    <form method="get" className="flex flex-wrap items-end gap-3">
      {keepDetail && <input type="hidden" name="detail" value="units" />}
      <label className="text-xs font-medium text-slate-600">
        <span className="block mb-1">{t('month')}</span>
        <input type="month" name="month" defaultValue={filter.month} required className={FIELD_CLASS} />
      </label>
      <label className="text-xs font-medium text-slate-600">
        <span className="block mb-1">{t('property')}</span>
        <select name="property" defaultValue={filter.propertyId ?? ''} className={FIELD_CLASS}>
          <option value="">{t('allProperties')}</option>
          {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <button type="submit" className="rounded-lg bg-brand-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-brand-700 transition-colors">
        {t('apply')}
      </button>
    </form>
  );
}
