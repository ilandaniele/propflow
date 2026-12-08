export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { ledgerPage } from '@/lib/accounting/books';
import { financeRoute, invalid, parseQuery } from '@/lib/accounting/http';
import { LedgerQuerySchema } from '@/lib/accounting/schemas';
import { syncJournal } from '@/lib/accounting/sync';

export function GET(request: Request) {
  return financeRoute('read', 'ledger', async (ctx) => {
    const query = parseQuery(LedgerQuerySchema, request.url);
    if (!query) return invalid();
    const sync = await syncJournal(ctx.orgId, query.period);
    return NextResponse.json({ ...(await ledgerPage(ctx.orgId, query.period, query.accountId, query.page, query.pageSize)), sync: sync.status });
  });
}
