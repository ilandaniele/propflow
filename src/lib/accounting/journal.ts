import { escapeCsvCell } from '@/lib/csv/escape';
import { formatCents } from './money';

export interface JournalLineRow {
  entryId: string;
  entryDate: string;
  description: string;
  currency: string;
  sourceType: string;
  sourceId: string | null;
  accountCode: string;
  accountName: string;
  debitCents: number;
  creditCents: number;
}

export interface LedgerRow extends JournalLineRow {
  balanceCents: number;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  currency: string;
  openingCents: number;
  debitCents: number;
  creditCents: number;
}

export const closingCents = (row: TrialBalanceRow) => row.openingCents + row.debitCents - row.creditCents;

/** Sequential entry number (asiento) per line, in the order lines are listed, starting after `offset` entries. */
export function numberEntries<T extends { entryId: string }>(lines: T[], offset = 0): Array<T & { entryNo: number }> {
  const numbers = new Map<string, number>();
  return lines.map((line) => {
    if (!numbers.has(line.entryId)) numbers.set(line.entryId, offset + numbers.size + 1);
    return { ...line, entryNo: numbers.get(line.entryId)! };
  });
}

const MONEY = /^-?\d+\.\d{2}$/;
const csvCell = (cell: string) => (MONEY.test(cell) ? cell : escapeCsvCell(cell));

function toCsv(header: string[], rows: string[][]): string {
  return '﻿' + [header, ...rows].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const reference = (line: JournalLineRow) => line.sourceId ?? line.entryId;

export function journalToCsv(lines: JournalLineRow[]): string {
  return toCsv(
    ['fecha', 'asiento', 'cuenta', 'glosa', 'debe', 'haber', 'moneda', 'referencia'],
    numberEntries(lines).map((l) => [
      l.entryDate, String(l.entryNo), l.accountCode, l.description,
      formatCents(l.debitCents), formatCents(l.creditCents), l.currency, reference(l),
    ]),
  );
}

export function ledgerToCsv(rows: LedgerRow[]): string {
  return toCsv(
    ['cuenta', 'nombre', 'fecha', 'glosa', 'debe', 'haber', 'saldo', 'moneda', 'referencia'],
    rows.map((r) => [
      r.accountCode, r.accountName, r.entryDate, r.description,
      formatCents(r.debitCents), formatCents(r.creditCents), formatCents(r.balanceCents), r.currency, reference(r),
    ]),
  );
}

export function trialBalanceToCsv(rows: TrialBalanceRow[]): string {
  return toCsv(
    ['cuenta', 'nombre', 'moneda', 'saldo_inicial', 'debe', 'haber', 'saldo_deudor', 'saldo_acreedor'],
    rows.map((r) => {
      const closing = closingCents(r);
      return [
        r.accountCode, r.accountName, r.currency, formatCents(r.openingCents),
        formatCents(r.debitCents), formatCents(r.creditCents),
        formatCents(Math.max(closing, 0)), formatCents(Math.max(-closing, 0)),
      ];
    }),
  );
}
