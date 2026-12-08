import { limaToday } from '@/lib/document-expirations/status';
import { isContractActiveOn, type AccessDenialReason } from './evaluate';
import { findContractForAccess, insertAccessEntry, type AccessContract } from './queries';
import { decodeAccessToken, extractAccessToken } from './token';

export type AccessCheck =
  | { result: 'granted'; tenantName: string; unitLabel: string }
  | { result: 'denied'; reason: AccessDenialReason; tenantName?: string; unitLabel?: string };

async function resolve(orgId: string, rawCode: string, now: Date): Promise<{ check: AccessCheck; contract: AccessContract | null }> {
  const decoded = decodeAccessToken(extractAccessToken(rawCode), orgId, now);
  if (!decoded.ok) {
    return { check: { result: 'denied', reason: decoded.reason === 'expired' ? 'expired_code' : 'invalid_code' }, contract: null };
  }

  const contract = await findContractForAccess(orgId, decoded.contractId);
  if (!contract) return { check: { result: 'denied', reason: 'contract_not_found' }, contract: null };

  const who = { tenantName: contract.tenantName, unitLabel: contract.unitLabel };
  if (!isContractActiveOn(contract, limaToday(now))) {
    return { check: { result: 'denied', reason: 'contract_inactive', ...who }, contract };
  }
  return { check: { result: 'granted', ...who }, contract };
}

/** Validates a scanned code against the scanner's org and logs the attempt, granted or denied. */
export async function verifyAndLogAccess(orgId: string, scannedBy: string, rawCode: string, now: Date = new Date()): Promise<AccessCheck> {
  const { check, contract } = await resolve(orgId, rawCode, now);
  await insertAccessEntry({
    orgId,
    contractId: contract?.contractId ?? null,
    tenantId: contract?.tenantId ?? null,
    unitId: contract?.unitId ?? null,
    method: 'qr',
    result: check.result,
    reason: check.result === 'denied' ? check.reason : null,
    scannedBy,
    createdAt: now,
  });
  return check;
}
