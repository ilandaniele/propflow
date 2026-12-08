import { describe, it, expect } from 'vitest';
import { isZip, readXlsxRows } from '@/lib/bank/read-xlsx';
import { parseStatementDate, parseStatementFile } from '@/lib/bank/parse-statement';
import { buildXlsx, buildZip } from '../../fixtures/xlsx';

describe('readXlsxRows', () => {
  it('reads shared strings, numbers and sparse cells of the first sheet', async () => {
    const bytes = await buildXlsx([['Fecha', 'Descripción & co', 'Monto'], [46086, 'TRANSF <JUAN>', 1200.5]]);
    expect(isZip(bytes)).toBe(true);
    expect(await readXlsxRows(bytes)).toEqual([
      ['Fecha', 'Descripción & co', 'Monto'],
      ['46086', 'TRANSF <JUAN>', '1200.5'],
    ]);
  });

  it('reads inline strings and fills skipped columns', async () => {
    const bytes = await buildZip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="A" r:id="rId7"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId7" Target="/xl/worksheets/data.xml"/></Relationships>',
      'xl/worksheets/data.xml': '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c><c r="C1"><v>5</v></c></row><row r="2"/></sheetData>',
    });
    expect(await readXlsxRows(bytes)).toEqual([['x', '', '5'], []]);
  });

  it('returns null for broken archives', async () => {
    expect(await readXlsxRows(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]))).toBeNull();
    expect(await readXlsxRows(await buildZip({ 'other.txt': 'hi' }))).toBeNull();
  });
});

describe('parseStatementFile', () => {
  it('parses an Excel statement like a CSV one', async () => {
    const bytes = await buildXlsx([
      ['Banco X'],
      ['Fecha', 'Descripción', 'Referencia', 'Abono', 'Cargo'],
      [46086, 'TRANSF JUAN PEREZ', 'OP-1', 1200, ''],
      ['06/03/2026', 'COMISION', '', '', 5],
    ]);
    const parsed = await parseStatementFile(bytes);
    expect(parsed).toMatchObject({ status: 'ok', skipped: 1 });
    expect(parsed.status === 'ok' && parsed.lines.map(({ postedOn, amount, reference }) => ({ postedOn, amount, reference })))
      .toEqual([{ postedOn: '2026-03-05', amount: '1200.00', reference: 'OP-1' }]);
  });

  it('keeps CSV bytes on the text path and flags unreadable zips', async () => {
    const csv = new TextEncoder().encode('Fecha,Descripcion,Monto\n05/03/2026,X,10');
    expect((await parseStatementFile(csv)).status).toBe('ok');
    expect((await parseStatementFile(await buildZip({ 'a.txt': 'a' }))).status).toBe('unreadable');
  });

  it('converts Excel serial dates', () => {
    expect(parseStatementDate('46086')).toBe('2026-03-05');
    expect(parseStatementDate('46086.5')).toBe('2026-03-05');
  });
});
