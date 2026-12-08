export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { financeRoute, invalid, jsonError, notFound, periodClosed } from '@/lib/accounting/http';
import { deleteManualEntry } from '@/lib/accounting/manual-entries';
import { IdSchema } from '@/lib/accounting/schemas';

export function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return financeRoute('write', 'entries-delete', async (ctx) => {
    const id = IdSchema.safeParse((await params).id);
    if (!id.success) return invalid();
    const result = await deleteManualEntry(ctx.orgId, id.data);
    if (result.status === 'not_found') return notFound();
    if (result.status === 'not_manual') return jsonError(409, 'NOT_MANUAL', 'Generated entries follow their payment or expense.');
    if (result.status === 'period_closed') return periodClosed(result.period);
    return new NextResponse(null, { status: 204 });
  });
}
