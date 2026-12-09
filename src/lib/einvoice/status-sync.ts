import { createOpenFacturaProvider, type OpenFacturaEnvironment } from './openfactura';
import { applyStatusChecks, listPendingSiiStatus, type StatusCheck } from './queries';
import { loadSiiConfigs } from './settings';

export const STATUS_SYNC_BATCH = 50;
/** Wall-clock budget of one run, below the cron request limit. */
export const STATUS_SYNC_BUDGET_MS = 150_000;
/** Lookups in flight at once, within OpenFactura's rate limit. */
export const STATUS_SYNC_CONCURRENCY = 3;

interface SyncOptions {
  limit?: number;
  budgetMs?: number;
  concurrency?: number;
}

export async function syncSiiStatuses({
  limit = STATUS_SYNC_BATCH,
  budgetMs = STATUS_SYNC_BUDGET_MS,
  concurrency = STATUS_SYNC_CONCURRENCY,
}: SyncOptions = {}) {
  const deadline = Date.now() + budgetMs;
  const pending = await listPendingSiiStatus(limit);
  const configs = await loadSiiConfigs([...new Set(pending.map((row) => row.orgId))]);

  let checked = 0;
  let resolved = 0;
  let failed = 0;
  // Results are written chunk by chunk, so a run that is cut short keeps what it already learned.
  // The first chunk always runs: a run must make progress however small the budget.
  for (let start = 0; start < pending.length; start += concurrency) {
    if (start > 0 && Date.now() >= deadline) break;
    const chunk = pending.slice(start, start + concurrency);
    const checks: StatusCheck[] = await Promise.all(chunk.map(async (row) => {
      const config = configs.get(row.orgId);
      // A document is looked up where it was emitted, whatever the org has configured now.
      const provider = config && createOpenFacturaProvider({ ...config, environment: (row.environment as OpenFacturaEnvironment | null) ?? config.environment });
      const status = provider ? await provider.fetchStatus(row.providerToken!) : null;
      return { id: row.id, orgId: row.orgId, status };
    }));
    await applyStatusChecks(checks);
    checked += checks.length;
    resolved += checks.filter((check) => check.status !== null && check.status !== 'sent').length;
    failed += checks.filter((check) => check.status === null).length;
  }
  return { checked, resolved, failed, skipped: pending.length - checked };
}
