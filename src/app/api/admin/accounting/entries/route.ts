export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { journalPage } from '@/lib/accounting/books';
import { financeRoute, invalid, jsonError, parseBody, parseQuery, periodClosed } from '@/lib/accounting/http';
import { createManualEntry } from '@/lib/accounting/manual-entries';
import { JournalQuerySchema, ManualEntrySchema } from '@/lib/accounting/schemas';
import { syncJournal } from '@/lib/accounting/sync';

export function GET(request: Request) {
  return financeRoute('read', 'journal', async (ctx) => {
    const query = parseQuery(JournalQuerySchema, request.url);
    if (!query) return invalid();
    const sync = await syncJournal(ctx.orgId, query.period);
    return NextResponse.json({ ...(await journalPage(ctx.orgId, query.period, query.page, query.pageSize)), sync: sync.status });
  });
}

export function POST(request: Request) {
  return financeRoute('write', 'entries-create', async (ctx) => {
    const input = await parseBody(ManualEntrySchema, request);
    if (!input) return invalid();
    const result = await createManualEntry(ctx.orgId, ctx.userId, input);
    if (result.status === 'period_closed') return periodClosed(result.period);
    if (result.status === 'invalid_account') return jsonError(400, 'INVALID_ACCOUNT', 'Unknown or inactive account.');
    return NextResponse.json({ id: result.id }, { status: 201 });
  });
}
