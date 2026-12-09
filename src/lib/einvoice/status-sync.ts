import { createOpenFacturaProvider } from './openfactura';
import type { EmitStatus } from './providers';
import { listPendingSiiStatus, updateEinvoiceStatuses } from './queries';
import { loadSiiConfigs } from './settings';

export const STATUS_SYNC_BATCH = 50;

export async function syncSiiStatuses(limit = STATUS_SYNC_BATCH) {
  const pending = await listPendingSiiStatus(limit);
  const configs = await loadSiiConfigs([...new Set(pending.map((row) => row.orgId))]);
  const providers = new Map([...configs].map(([orgId, config]) => [orgId, createOpenFacturaProvider(config)]));

  const updates: { id: string; orgId: string; status: EmitStatus }[] = [];
  let failed = 0;
  for (const row of pending) {
    const status = await providers.get(row.orgId)?.fetchStatus(row.providerToken!);
    if (status) updates.push({ id: row.id, orgId: row.orgId, status });
    else failed++;
  }
  await updateEinvoiceStatuses(updates);
  return {
    checked: pending.length,
    resolved: updates.filter((update) => update.status !== 'sent').length,
    failed,
  };
}
