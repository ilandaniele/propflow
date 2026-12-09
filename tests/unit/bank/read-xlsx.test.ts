import { describe, it, expect } from 'vitest';
import { isZip, readXlsxRows } from '@/lib/bank/read-xlsx';
import { parseStatementDate, parseStatementFile } from '@/lib/bank/parse-statement';
import { buildXlsx, buildZip } from '../../fixtures/xlsx';

const MAX_ROWS = 50;

const sheetFiles = (sheetData: string, sharedStrings = '<sst/>') => ({
  'xl/workbook.xml': '<workbook><sheets><sheet name="A" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${sheetData}</sheetData></worksheet>`,
  'xl/sharedStrings.xml': sharedStrings,
});
const readSheet = async (sheetData: string, sharedStrings?: string, maxRows = MAX_ROWS) =>
  readXlsxRows(await buildZip(sheetFiles(sheetData, sharedStrings)), maxRows);

describe('readXlsxRows', () => {
  it('reads shared strings, numbers and sparse cells of the first sheet', async () => {
    const bytes = await buildXlsx([['Fecha', 'Descripción & co', 'Monto'], [46086, 'TRANSF <JUAN>', 1200.5]]);
    expect(isZip(bytes)).toBe(true);
    expect(await readXlsxRows(bytes, MAX_ROWS)).toEqual([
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
    expect(await readXlsxRows(bytes, MAX_ROWS)).toEqual([['x', '', '5'], []]);
  });

  it('returns null for broken archives', async () => {
    expect(await readXlsxRows(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]), MAX_ROWS)).toBeNull();
    expect(await readXlsxRows(await buildZip({ 'other.txt': 'hi' }), MAX_ROWS)).toBeNull();
  });
});

describe('readXlsxRows hardening', () => {
  it('ignores cells beyond the column cap and caps the cells scanned per row', async () => {
    const wide = Array.from({ length: 300 }, (_, i) => `<c><v>${i + 2}</v></c>`).join('');
    const rows = await readSheet(`<row><c r="A1"><v>1</v></c><c r="ZZZZ1"><v>9</v></c><c r="XFD1"><v>9</v></c>${wide}</row>`);
    expect(rows?.[0].length).toBeLessThanOrEqual(64);
    expect(rows?.[0][0]).toBe('1');
  });

  it('stops reading after maxRows + 1 rows', async () => {
    const rows = await readSheet(Array.from({ length: 20 }, (_, i) => `<row><c r="A1"><v>${i}</v></c></row>`).join(''), undefined, 5);
    expect(rows?.length).toBe(6);
  });

  it('stops at an unterminated tag instead of scanning on', async () => {
    expect(await readSheet('<row><c r="A1"><v>1</v></c></row><row><c r="A1"><v>2')).toEqual([['1']]);
    expect(await readSheet('<row><c r="A1" t="s"><v>0</v></c></row>', '<sst><si><t>ok</t></si><si><t>lost<rPh><t>x</t></si>')).toEqual([['ok']]);
    expect(await readSheet(`<row ${'<row '.repeat(50_000)}`)).toEqual([]);
  });

  it('does not confuse similarly named tags', async () => {
    expect(await readSheet('<rowBreaks><brk/></rowBreaks><row><cfRule/><c r="A1"><v>1</v></c></row>')).toEqual([['1']]);
  });

  it('skips phonetic runs and caps shared strings and their length', async () => {
    const strings = `<sst><si><t>Juan</t><rPh sb="0"><t>fonetico</t></rPh></si><si><t>${'x'.repeat(5_000)}</t></si></sst>`;
    const rows = await readSheet('<row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>', strings);
    expect(rows?.[0][0]).toBe('Juan');
    expect(rows?.[0][1].length).toBe(1_000);

    const many = `<sst>${'<si><t>a</t></si>'.repeat(50_000)}<si><t>late</t></si></sst>`;
    expect((await readSheet('<row><c r="A1" t="s"><v>50000</v></c></row>', many))?.[0][0]).toBe('');
  });

  it('replaces numeric entities outside the Unicode range or in the surrogate block', async () => {
    const rows = await readSheet('<row><c r="A1" t="inlineStr"><is><t>&#65;&#x1F600;&#xD800;&#1114112;&#99999999999;&#x110000;</t></is></c></row>');
    expect(rows).toEqual([['A\u{1F600}\uFFFD\uFFFD\uFFFD\uFFFD']]);
  });

  it('rejects an entry above the per-entry cap and a zip above the total inflate budget', async () => {
    expect(await readSheet(`<row><c r="A1" t="inlineStr"><is><t>${'a'.repeat(2_100_000)}</t></is></c></row>`)).toBeNull();
    const files = sheetFiles('<row/>', `<sst>${' '.repeat(1_900_000)}</sst>`);
    const padded = { ...files, 'xl/worksheets/sheet1.xml': `<sheetData>${' '.repeat(1_900_000)}</sheetData>`, 'xl/workbook.xml': `${files['xl/workbook.xml']}${' '.repeat(1_900_000)}` };
    expect(await readXlsxRows(await buildZip(padded), MAX_ROWS)).toBeNull();
  });

  it('turns parser exceptions into null', async () => {
    const bytes = await buildZip(sheetFiles('<row/>'));
    expect(await readXlsxRows(bytes.subarray(0, bytes.length - 30), MAX_ROWS)).toBeNull();
    const corrupt = await buildZip(sheetFiles('<row/>'));
    corrupt.fill(0xff, 40, 60);
    expect(await readXlsxRows(corrupt, MAX_ROWS)).toBeNull();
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

  it('flags sheets with more rows than a statement can hold', async () => {
    const header = '<row><c r="A1" t="inlineStr"><is><t>Fecha</t></is></c></row>';
    const rows = '<row><c r="A1"><v>1</v></c></row>'.repeat(1_200);
    expect((await parseStatementFile(await buildZip(sheetFiles(header + rows)))).status).toBe('too_many_rows');
  });

  it('converts Excel serial dates', () => {
    expect(parseStatementDate('46086')).toBe('2026-03-05');
    expect(parseStatementDate('46086.5')).toBe('2026-03-05');
  });
});
