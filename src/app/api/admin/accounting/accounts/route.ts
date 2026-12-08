export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { createAccount, listAccounts } from '@/lib/accounting/accounts';
import { conflict, financeRoute, invalid, parseBody, parseQuery } from '@/lib/accounting/http';
import { AccountCreateSchema, PageSchema } from '@/lib/accounting/schemas';
import { isUniqueViolation } from '@/lib/db/errors';

export function GET(request: Request) {
  return financeRoute('read', 'accounts-list', async (ctx) => {
    const query = parseQuery(PageSchema, request.url);
    if (!query) return invalid();
    const { items, hasMore } = await listAccounts(ctx.orgId, query.page, query.pageSize);
    return NextResponse.json({ items, page: query.page, pageSize: query.pageSize, hasMore });
  });
}

export function POST(request: Request) {
  return financeRoute('write', 'accounts-create', async (ctx) => {
    const input = await parseBody(AccountCreateSchema, request);
    if (!input) return invalid();
    try {
      return NextResponse.json(await createAccount(ctx.orgId, input), { status: 201 });
    } catch (e) {
      if (isUniqueViolation(e)) return conflict();
      throw e;
    }
  });
}
