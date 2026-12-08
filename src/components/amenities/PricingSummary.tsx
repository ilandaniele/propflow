import { getTranslations } from 'next-intl/server';
import { formatMoney } from '@/lib/finance/format-money';
import type { BookingRulesDefaults } from './BookingRulesFields';

export async function PricingSummary({ rules }: { rules: BookingRulesDefaults }) {
  const t = await getTranslations('amenities.pricing');
  const fee = Number(rules.fee);
  const deposit = Number(rules.deposit);
  if (fee + deposit === 0 && rules.monthlyLimit === null) return null;

  const parts = [
    fee + deposit === 0 ? t('free') : t('fee', { amount: formatMoney(fee) }),
    deposit > 0 && t('deposit', { amount: formatMoney(deposit) }),
    fee + deposit > 0 && t('cancelUntil', { hours: rules.cancelHours }),
    rules.monthlyLimit !== null && t('monthlyLimit', { count: rules.monthlyLimit }),
  ].filter(Boolean);

  return <p className="text-sm text-slate-600">{parts.join(' · ')}</p>;
}
