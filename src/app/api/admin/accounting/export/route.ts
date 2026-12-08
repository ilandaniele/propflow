export const dynamic = 'force-dynamic';

import { journalLinesFor, ledgerLines, trialBalance } from '@/lib/accounting/books';
import { csvResponse, financeRoute, invalid, parseQuery } from '@/lib/accounting/http';
import { journalToCsv, ledgerToCsv, trialBalanceToCsv } from '@/lib/accounting/journal';
import { ExportQuerySchema } from '@/lib/accounting/schemas';
import { syncJournal } from '@/lib/accounting/sync';
import { log } from '@/lib/log';

const BOOKS = {
  journal: { filename: 'libro-diario', csv: async (orgId: string, period: string) => journalToCsv(await journalLinesFor(orgId, period)) },
  ledger: { filename: 'libro-mayor', csv: async (orgId: string, period: string) => ledgerToCsv(await ledgerLines(orgId, period)) },
  'trial-balance': { filename: 'balance-comprobacion', csv: async (orgId: string, period: string) => trialBalanceToCsv(await trialBalance(orgId, period)) },
};

export function GET(request: Request) {
  return financeRoute('read', 'export', async (ctx) => {
    const query = parseQuery(ExportQuerySchema, request.url);
    if (!query) return invalid();
    const { month, book } = query;
    await syncJournal(ctx.orgId, month);
    const csv = await BOOKS[book].csv(ctx.orgId, month);
    log.adminAction(ctx.userId, 'accounting.export', book, month);
    return csvResponse(csv, `${BOOKS[book].filename}-${month}.csv`);
  });
}
