import { describe, it, expect } from 'vitest';
import { buildChargeBreakdown, RENT_CONCEPT } from '@/lib/finance/charge-breakdown';
import { chargeBreakdownCsv } from '@/lib/finance/charge-breakdown-csv';
import { ChargeBreakdownQuerySchema } from '@/lib/schemas/charge-breakdown';

describe('buildChargeBreakdown', () => {
  it('pivots concept/month rows into a Jan-Dec matrix with totals, rent first', () => {
    const report = buildChargeBreakdown([
      { concept: 'Mantenimiento ascensor', month: 3, total: 50.106 },
      { concept: RENT_CONCEPT, month: 1, total: 1000 },
      { concept: RENT_CONCEPT, month: 2, total: 1000 },
      { concept: 'Agua', month: 1, total: 30 },
      { concept: 'Agua', month: 1, total: 12.5 },
      { concept: 'Agua', month: 12, total: 40 },
    ]);

    expect(report.rows.map((row) => row.concept)).toEqual([RENT_CONCEPT, 'Agua', 'Mantenimiento ascensor']);
    expect(report.rows[1].months).toEqual([42.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40]);
    expect(report.rows[1].total).toBe(82.5);
    expect(report.rows[2].months[2]).toBe(50.11);
    expect(report.monthTotals).toEqual([1042.5, 1000, 50.11, 0, 0, 0, 0, 0, 0, 0, 0, 40]);
    expect(report.total).toBe(2132.61);
  });

  it('returns an empty matrix for no rows', () => {
    const report = buildChargeBreakdown([]);
    expect(report.rows).toEqual([]);
    expect(report.monthTotals).toEqual(Array(12).fill(0));
    expect(report.total).toBe(0);
  });

  it('ignores months outside 1-12', () => {
    const report = buildChargeBreakdown([{ concept: 'Agua', month: 13, total: 5 }, { concept: 'Agua', month: 0, total: 5 }]);
    expect(report.total).toBe(0);
  });
});

describe('chargeBreakdownCsv', () => {
  it('writes one line per concept plus a totals line, with labels and escaping', () => {
    const report = buildChargeBreakdown([
      { concept: RENT_CONCEPT, month: 1, total: 1000 },
      { concept: '=cmd', month: 2, total: 10 },
      { concept: '', month: 2, total: 5 },
    ]);
    const csv = chargeBreakdownCsv(report, { rent: 'Alquiler', noConcept: 'Sin concepto', total: 'Total', concept: 'Concepto', months: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'] });
    const lines = csv.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Concepto,Ene,Feb,Mar,Abr,May,Jun,Jul,Ago,Sep,Oct,Nov,Dic,Total');
    expect(lines[1]).toBe('Alquiler,1000.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,1000.00');
    expect(lines).toContain("'=cmd,0.00,10.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,10.00");
    expect(lines).toContain('Sin concepto,0.00,5.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,5.00');
    expect(lines.at(-1)).toBe('Total,1000.00,15.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,1015.00');
  });
});

describe('ChargeBreakdownQuerySchema', () => {
  it('defaults the year to the Lima calendar and drops empty filters', () => {
    const parsed = ChargeBreakdownQuerySchema.parse({ property_id: '', unit_id: '' });
    expect(parsed.year).toBeGreaterThanOrEqual(2000);
    expect(parsed.property_id).toBeUndefined();
    expect(parsed.unit_id).toBeUndefined();
  });

  it('rejects bad years and oversized ids', () => {
    expect(ChargeBreakdownQuerySchema.safeParse({ year: 'abc' }).success).toBe(false);
    expect(ChargeBreakdownQuerySchema.safeParse({ year: '1999' }).success).toBe(false);
    expect(ChargeBreakdownQuerySchema.safeParse({ unit_id: 'x'.repeat(65) }).success).toBe(false);
  });
});
