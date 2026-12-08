export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { deleteAccount, updateAccount } from '@/lib/accounting/accounts';
import { conflict, financeRoute, invalid, jsonError, notFound, parseBody } from '@/lib/accounting/http';
import { AccountUpdateSchema, IdSchema } from '@/lib/accounting/schemas';
import { isUniqueViolation } from '@/lib/db/errors';

type Params = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Params) {
  return financeRoute('write', 'accounts-update', async (ctx) => {
    const id = IdSchema.safeParse((await params).id);
    const patch = await parseBody(AccountUpdateSchema, request);
    if (!id.success || !patch) return invalid();
    try {
      const account = await updateAccount(ctx.orgId, id.data, patch);
      return account ? NextResponse.json(account) : notFound();
    } catch (e) {
      if (isUniqueViolation(e)) return conflict();
      throw e;
    }
  });
}

export function DELETE(_request: Request, { params }: Params) {
  return financeRoute('write', 'accounts-delete', async (ctx) => {
    const id = IdSchema.safeParse((await params).id);
    if (!id.success) return invalid();
    const result = await deleteAccount(ctx.orgId, id.data);
    if (result === 'not_found') return notFound();
    if (result === 'in_use') return jsonError(409, 'ACCOUNT_IN_USE', 'Account has entries; deactivate it instead.');
    return new NextResponse(null, { status: 204 });
  });
}
