export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/auth/guards';
import { mutationRateLimit } from '@/lib/ratelimit';
import { ChargeBreakdownQuerySchema } from '@/lib/schemas/charge-breakdown';
import { chargeBreakdown } from '@/lib/finance/charge-breakdown-query';
import { chargeBreakdownCsv } from '@/lib/finance/charge-breakdown-csv';
import { MONTH_KEYS } from '@/lib/finance/charge-breakdown';

export async function GET(request: NextRequest): Promise<NextResponse> {
  let ctx;
  try { ctx = await requireAdmin(); } catch {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Admin access required.' } }, { status: 401 });
  }

  if (!mutationRateLimit(ctx.userId, 'charge-breakdown-export').success) {
    return NextResponse.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests.' } }, { status: 429 });
  }

  const parsed = ChargeBreakdownQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid year, property or unit.' } }, { status: 400 });
  }

  const { year, property_id: propertyId, unit_id: unitId } = parsed.data;
  const [report, t] = await Promise.all([
    chargeBreakdown(ctx.orgId, { year, propertyId, unitId }),
    getTranslations('chargeBreakdown'),
  ]);
  const csv = chargeBreakdownCsv(report, {
    concept: t('concept'),
    rent: t('rent'),
    noConcept: t('noConcept'),
    total: t('total'),
    months: MONTH_KEYS.map((key) => t(`months.${key}`)),
  });

  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="charges-${year}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
