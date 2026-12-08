export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { seedTemplate } from '@/lib/accounting/accounts';
import { financeRoute, invalid, parseBody } from '@/lib/accounting/http';
import { SeedTemplateSchema } from '@/lib/accounting/schemas';

export function POST(request: Request) {
  return financeRoute('write', 'accounts-seed', async (ctx) => {
    const input = await parseBody(SeedTemplateSchema, request);
    if (!input) return invalid();
    return NextResponse.json({ inserted: await seedTemplate(ctx.orgId, input.template) });
  });
}
