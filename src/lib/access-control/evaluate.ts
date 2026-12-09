export type AccessDenialReason = 'invalid_code' | 'expired_code' | 'contract_not_found' | 'contract_inactive';

export interface ContractWindow {
  status: string;
  startDate: string;
  endDate: string | null;
}

/** A contract opens the door only while active and inside its date range (YYYY-MM-DD, org-local today). */
export function isContractActiveOn(contract: ContractWindow, today: string): boolean {
  if (contract.status !== 'active') return false;
  if (contract.startDate > today) return false;
  return contract.endDate === null || contract.endDate >= today;
}

export function reasonMessageKey(reason: string): string {
  return `reason.${reason}`;
}
