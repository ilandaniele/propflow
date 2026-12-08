export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { trialBalance } from '@/lib/accounting/books';
import { financeRoute, invalid, parseQuery } from '@/lib/accounting/http';
import { TrialBalanceQuerySchema } from '@/lib/accounting/schemas';
import { syncJournal } from '@/lib/accounting/sync';

export function GET(request: Request) {
  return financeRoute('read', 'trial-balance', async (ctx) => {
    const query = parseQuery(TrialBalanceQuerySchema, request.url);
    if (!query) return invalid();
    const sync = await syncJournal(ctx.orgId, query.period);
    return NextResponse.json({ items: await trialBalance(ctx.orgId, query.period), sync: sync.status });
  });
}
