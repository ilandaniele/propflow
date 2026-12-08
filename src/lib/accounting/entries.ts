import { toCents } from './money';
import type { PostingRole } from './templates';

export type EntrySource = 'payment' | 'expense' | 'manual';

export interface DraftLine {
  accountId: string;
  debitCents: number;
  creditCents: number;
}

export interface EntryDraft {
  entryDate: string;
  description: string;
  currency: string;
  sourceType: EntrySource;
  sourceId: string | null;
  lines: DraftLine[];
}

export type EntryProblem = 'too_few_lines' | 'invalid_line' | 'unbalanced';

export type RoleAccounts = Record<PostingRole, string>;

export interface JournalPayment {
  id: string;
  paidAt: string;
  amount: string;
  currency: string;
  method: string;
  tenantName: string | null;
  reference: string | null;
}

export interface JournalExpense {
  id: string;
  incurredOn: string;
  amount: string;
  currency: string;
  description: string;
  categoryName: string | null;
}

const isCents = (value: number) => Number.isSafeInteger(value) && value >= 0;

function isValidLine(line: DraftLine): boolean {
  return isCents(line.debitCents) && isCents(line.creditCents) && (line.debitCents === 0) !== (line.creditCents === 0);
}

export function totals(lines: DraftLine[]): { debitCents: number; creditCents: number } {
  return lines.reduce(
    (sum, line) => ({ debitCents: sum.debitCents + line.debitCents, creditCents: sum.creditCents + line.creditCents }),
    { debitCents: 0, creditCents: 0 },
  );
}

/** Null when the lines form a valid double entry: two or more one-sided lines whose debits equal credits. */
export function entryProblem(lines: DraftLine[]): EntryProblem | null {
  if (lines.length < 2) return 'too_few_lines';
  if (!lines.every(isValidLine)) return 'invalid_line';
  const sum = totals(lines);
  return sum.debitCents === sum.creditCents ? null : 'unbalanced';
}

function twoLineEntry(debitAccountId: string, creditAccountId: string, cents: number): DraftLine[] {
  return [
    { accountId: debitAccountId, debitCents: cents, creditCents: 0 },
    { accountId: creditAccountId, debitCents: 0, creditCents: cents },
  ];
}

export function paymentEntry(payment: JournalPayment, accounts: RoleAccounts): EntryDraft {
  const moneyAccount = payment.method === 'cash' ? accounts.cash : accounts.bank;
  return {
    entryDate: payment.paidAt,
    description: ['Cobro alquiler', payment.tenantName, payment.reference].filter(Boolean).join(' - '),
    currency: payment.currency,
    sourceType: 'payment',
    sourceId: payment.id,
    lines: twoLineEntry(moneyAccount, accounts.income, toCents(payment.amount)),
  };
}

export function expenseEntry(expense: JournalExpense, accounts: RoleAccounts): EntryDraft {
  return {
    entryDate: expense.incurredOn,
    description: [expense.categoryName, expense.description].filter(Boolean).join(' - '),
    currency: expense.currency,
    sourceType: 'expense',
    sourceId: expense.id,
    lines: twoLineEntry(accounts.expense, accounts.bank, toCents(expense.amount)),
  };
}

/** Stable digest of everything a generated entry books; a change means the entry must be regenerated. */
export function fingerprint(draft: EntryDraft): string {
  return JSON.stringify([draft.entryDate, draft.currency, draft.description, draft.lines.map((l) => [l.accountId, l.debitCents, l.creditCents])]);
}
