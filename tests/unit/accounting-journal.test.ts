import { describe, it, expect } from 'vitest';
import { journalToCsv, ledgerToCsv, numberEntries, trialBalanceToCsv, closingCents } from '@/lib/accounting/journal';

const line = (entryId: string, debitCents: number, creditCents: number) => ({
  entryId, entryDate: '2026-10-05', description: 'Cobro, alquiler', currency: 'PEN', sourceType: 'payment',
  sourceId: `src-${entryId}`, accountCode: debitCents ? '1041' : '7542', accountName: 'Cuenta', debitCents, creditCents,
});

describe('numberEntries', () => {
  it('numbers entries in listing order, after the offset', () => {
    const numbered = numberEntries([line('a', 1, 0), line('a', 0, 1), line('b', 1, 0)], 10);
    expect(numbered.map((l) => l.entryNo)).toEqual([11, 11, 12]);
  });
});

describe('CSV writers', () => {
  it('journal CSV has BOM, header, cents formatted and escaped glosa', () => {
    const csv = journalToCsv([line('a', 85000, 0), line('a', 0, 85000)]);
    expect(csv.startsWith('﻿fecha,asiento,cuenta,glosa,debe,haber,moneda,referencia\r\n')).toBe(true);
    expect(csv).toContain('2026-10-05,1,1041,"Cobro, alquiler",850.00,0.00,PEN,src-a\r\n');
    expect(csv).toContain(',0.00,850.00,PEN,src-a\r\n');
  });

  it('ledger CSV includes running balance', () => {
    const csv = ledgerToCsv([{ ...line('a', 1050, 0), balanceCents: -25 }]);
    expect(csv).toContain(',10.50,0.00,-0.25,PEN,src-a');
  });

  it('trial balance splits closing into debit or credit balance', () => {
    const row = { accountCode: '7542', accountName: 'Alquileres', currency: 'PEN', openingCents: -1000, debitCents: 0, creditCents: 500 };
    expect(closingCents(row)).toBe(-1500);
    expect(trialBalanceToCsv([row])).toContain('7542,Alquileres,PEN,-10.00,0.00,5.00,0.00,15.00');
  });
});
