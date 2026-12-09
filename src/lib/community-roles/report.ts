import { loadAssemblies } from '@/lib/assemblies/queries';
import type { AssemblySummary } from '@/lib/assemblies/summary';
import { loadMonthCommonExpenses } from '@/lib/finance/common-expenses';
import { balancesByUnit, formerOccupantsDebtCents, loadContractBalances, type UnitBalance } from '@/lib/finance/contract-balances';
import type { MonthExpenseBreakdown } from '@/lib/finance/common-expense-breakdown';
import { listPropertyFunds } from '@/lib/funds/queries';

export interface CommitteeReport {
  units: UnitBalance[];
  totals: { balanceCents: number; overdueCents: number; unitsInArrears: number };
  /** Debt left by contracts that already ended, for the whole property and never attributed to a unit. */
  formerOccupantsDebtCents: number;
  expenses: MonthExpenseBreakdown;
  funds: Array<{ id: string; name: string; balanceCents: number }>;
  assemblies: AssemblySummary[];
}

/** Community-level figures of one property: units carry only their label and the balance of their active contract, never who lives there. */
export async function loadCommitteeReport(orgId: string, propertyId: string, month: string, today: string): Promise<CommitteeReport> {
  const [balances, expenses, funds, assemblies] = await Promise.all([
    loadContractBalances(orgId, { propertyId }, today),
    loadMonthCommonExpenses(orgId, propertyId, month),
    listPropertyFunds(orgId, propertyId),
    loadAssemblies(orgId, { propertyIds: [propertyId] }),
  ]);
  const units = balancesByUnit(balances);
  return {
    units,
    totals: {
      balanceCents: units.reduce((sum, unit) => sum + unit.balanceCents, 0),
      overdueCents: units.reduce((sum, unit) => sum + unit.overdueCents, 0),
      unitsInArrears: units.filter((unit) => unit.overdueCents > 0).length,
    },
    formerOccupantsDebtCents: formerOccupantsDebtCents(balances),
    expenses,
    funds: funds.map(({ id, name, balanceCents }) => ({ id, name, balanceCents })),
    assemblies,
  };
}
