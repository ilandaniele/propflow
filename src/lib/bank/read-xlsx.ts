const MAX_ENTRY_BYTES = 2_000_000;
const MAX_TOTAL_INFLATED_BYTES = 5_000_000;
const MAX_COLUMNS = 64;
const MAX_CELLS_PER_ROW = 128;
const MAX_SHARED_STRINGS = 50_000;
const MAX_STRING_LENGTH = 1_000;
const MAX_CODE_POINT = 0x10ffff;
const SURROGATES_START = 0xd800;
const SURROGATES_END = 0xdfff;
const REPLACEMENT_CHARACTER = '\uFFFD';
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const SHARED_STRINGS_PATH = 'xl/sharedStrings.xml';
const STORED = 0;
const DEFLATED = 8;

type ZipEntry = { method: number; size: number; offset: number; compressedSize: number };

export function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== EOCD_SIGNATURE) eocd -= 1;
  if (eocd < 0) return null;

  const entries = new Map<string, ZipEntry>();
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) return null;
    const nameLength = view.getUint16(cursor + 28, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.set(name, {
      method: view.getUint16(cursor + 10, true),
      compressedSize: view.getUint32(cursor + 20, true),
      size: view.getUint32(cursor + 24, true),
      offset: view.getUint32(cursor + 42, true),
    });
    cursor += 46 + nameLength + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
  return entries;
}

type InflateBudget = { remaining: number };

async function inflate(data: Uint8Array, limit: number): Promise<Uint8Array | null> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let position = 0;
  for (const part of chunks) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

async function readEntry(bytes: Uint8Array, entries: Map<string, ZipEntry>, name: string, budget: InflateBudget): Promise<string | null> {
  const entry = entries.get(name);
  const limit = Math.min(MAX_ENTRY_BYTES, budget.remaining);
  if (!entry || entry.size > limit) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (entry.offset + 30 > bytes.length || view.getUint32(entry.offset, true) !== LOCAL_SIGNATURE) return null;
  const start = entry.offset + 30 + view.getUint16(entry.offset + 26, true) + view.getUint16(entry.offset + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  const raw = entry.method === STORED ? (data.length <= limit ? data : null) : entry.method === DEFLATED ? await inflate(data, limit).catch(() => null) : null;
  if (!raw) return null;
  budget.remaining -= raw.length;
  return new TextDecoder().decode(raw);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeCodePoint(code: string): string {
  const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
  const valid = point <= MAX_CODE_POINT && !(point >= SURROGATES_START && point <= SURROGATES_END);
  return valid ? String.fromCodePoint(point) : REPLACEMENT_CHARACTER;
}

function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) =>
    code[0] === '#' ? decodeCodePoint(code) : ENTITIES[code.toLowerCase()],
  );
}

const attribute = (attributes: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];

type XmlElement = { attributes: string; body: string };

const NAME_TERMINATORS = new Set([' ', '\t', '\r', '\n', '>', '/']);

/** Linear scan for non-nested `<tag ...>body</tag>` and `<tag .../>`; stops at the first unterminated tag. */
function* elements(xml: string, tag: string): Generator<XmlElement> {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let cursor = 0;
  for (;;) {
    const start = xml.indexOf(open, cursor);
    if (start < 0) return;
    const nameEnd = start + open.length;
    if (!NAME_TERMINATORS.has(xml[nameEnd])) {
      cursor = nameEnd;
      continue;
    }
    const tagEnd = xml.indexOf('>', nameEnd);
    if (tagEnd < 0) return;
    if (xml[tagEnd - 1] === '/') {
      yield { attributes: xml.slice(nameEnd, tagEnd - 1), body: '' };
      cursor = tagEnd + 1;
      continue;
    }
    const end = xml.indexOf(close, tagEnd + 1);
    if (end < 0) return;
    yield { attributes: xml.slice(nameEnd, tagEnd), body: xml.slice(tagEnd + 1, end) };
    cursor = end + close.length;
  }
}

function firstElement(xml: string, tag: string): XmlElement | undefined {
  const first = elements(xml, tag).next();
  return first.done ? undefined : first.value;
}

function withoutElements(xml: string, tag: string): string {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  let kept = '';
  let cursor = 0;
  for (;;) {
    const start = xml.indexOf(open, cursor);
    const end = start < 0 ? -1 : xml.indexOf(close, start);
    if (end < 0) return kept + xml.slice(cursor, start < 0 ? undefined : start);
    kept += xml.slice(cursor, start);
    cursor = end + close.length;
  }
}

function textRuns(xml: string): string {
  const runs: string[] = [];
  for (const run of elements(withoutElements(xml, 'rPh'), 't')) runs.push(decodeXml(run.body));
  return runs.join('').slice(0, MAX_STRING_LENGTH);
}

function sharedStrings(xml: string | null): string[] {
  const strings: string[] = [];
  if (!xml) return strings;
  for (const item of elements(xml, 'si')) {
    if (strings.length >= MAX_SHARED_STRINGS) break;
    strings.push(textRuns(item.body));
  }
  return strings;
}

function columnIndex(reference: string | undefined, fallback: number): number {
  const letters = reference ? /^[A-Z]{1,4}/.exec(reference)?.[0] : undefined;
  return letters ? [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1 : fallback;
}

function cellValue(attributes: string, body: string, strings: string[]): string {
  const type = attribute(attributes, 't');
  if (type === 'inlineStr') return textRuns(body);
  const value = decodeXml(firstElement(body, 'v')?.body ?? '').slice(0, MAX_STRING_LENGTH);
  return type === 's' ? (strings[Number(value)] ?? '') : value;
}

function rowCells(body: string, strings: string[]): string[] {
  const cells: string[] = [];
  let scanned = 0;
  for (const cell of elements(body, 'c')) {
    scanned += 1;
    if (scanned > MAX_CELLS_PER_ROW) break;
    const index = columnIndex(attribute(cell.attributes, 'r'), cells.length);
    if (index >= MAX_COLUMNS) continue;
    cells[index] = cellValue(cell.attributes, cell.body, strings);
  }
  return Array.from(cells, (value) => value ?? '');
}

function sheetRows(xml: string, strings: string[], maxRows: number): string[][] {
  const rows: string[][] = [];
  for (const row of elements(xml, 'row')) {
    rows.push(rowCells(row.body, strings));
    if (rows.length > maxRows) break;
  }
  return rows;
}

async function firstSheetPath(bytes: Uint8Array, entries: Map<string, ZipEntry>, budget: InflateBudget): Promise<string | null> {
  const workbook = await readEntry(bytes, entries, 'xl/workbook.xml', budget);
  const rels = await readEntry(bytes, entries, 'xl/_rels/workbook.xml.rels', budget);
  const sheet = workbook ? firstElement(workbook, 'sheet') : undefined;
  const sheetId = sheet && attribute(sheet.attributes, 'r:id');
  if (!sheetId || !rels) return null;
  let target: string | undefined;
  for (const relation of elements(rels, 'Relationship')) {
    if (attribute(relation.attributes, 'Id') === sheetId) {
      target = attribute(relation.attributes, 'Target');
      break;
    }
  }
  if (!target) return null;
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
}

async function readFirstSheet(bytes: Uint8Array, maxRows: number): Promise<string[][] | null> {
  const entries = zipEntries(bytes);
  if (!entries) return null;
  const budget = { remaining: MAX_TOTAL_INFLATED_BYTES };
  const sheetPath = await firstSheetPath(bytes, entries, budget);
  if (!sheetPath) return null;
  const sheet = await readEntry(bytes, entries, sheetPath, budget);
  if (!sheet) return null;
  const strings = await readEntry(bytes, entries, SHARED_STRINGS_PATH, budget);
  if (strings === null && entries.has(SHARED_STRINGS_PATH)) return null;
  return sheetRows(sheet, sharedStrings(strings), maxRows);
}

/** Reads at most `maxRows + 1` rows so callers can tell an oversized sheet apart; any malformed input yields null. */
export async function readXlsxRows(bytes: Uint8Array, maxRows: number): Promise<string[][] | null> {
  try {
    return await readFirstSheet(bytes, maxRows);
  } catch {
    return null;
  }
}
