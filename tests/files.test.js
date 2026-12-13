import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { readXlsx, readTable, decodeText } from '../src/files.js';

// Минимальный ZIP: локальные заголовки + центральный каталог.
function zip(files, { deflate = true } = {}) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflate ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(zlib.crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(deflate ? 8 : 0, 10);
    head.writeUInt32LE(zlib.crc32(raw), 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(nameBuf.length, 28);
    head.writeUInt32LE(offset, 42);
    parts.push(local, nameBuf, data);
    central.push(head, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  const buf = Buffer.concat([...parts, dir, end]);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
}

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const book = (sheets) => ({
  'xl/workbook.xml': `<?xml version="1.0"?><workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${
    sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${
    sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="x/worksheet" Target="worksheets/${s.file}"/>`).join('')}</Relationships>`,
  'xl/styles.xml': `<styleSheet ${NS}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="2"/></cellXfs></styleSheet>`,
  'xl/sharedStrings.xml': `<sst ${NS}><si><t>Клиент</t></si><si><t>Дата</t></si><si><r><t>Анна </t></r><r><t>Иванова</t></r></si><si><t>Сумма &amp; чек</t></si></sst>`,
  ...Object.fromEntries(sheets.map((s) => [`xl/worksheets/${s.file}`, `<worksheet ${NS}><sheetData>${s.rows}</sheetData></worksheet>`])),
});

const MAIN_ROWS = `
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>3</v></c></row>
<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"><v>46331</v></c><c r="C2" s="3"><v>1900.5</v></c></row>
<row r="3"></row>
<row r="4"><c r="A4" t="inlineStr"><is><t>Ольга</t></is></c><c r="B4" s="2"><v>46332.75</v></c><c r="D4"><v>7</v></c></row>`;

test('readXlsx: строки, даты по стилю, пропуски ячеек', async () => {
  const rows = await readXlsx(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }])));
  assert.deepEqual(rows, [
    ['Клиент', 'Дата', 'Сумма & чек'],
    ['Анна Иванова', '05.11.2026', '1900.5'],
    ['Ольга', '06.11.2026', '', '7'],
  ]);
});

test('readXlsx: первый лист книги, даже если его файл не sheet1.xml', async () => {
  const other = '<row r="1"><c r="A1" t="inlineStr"><is><t>не тот лист</t></is></c></row>';
  const rows = await readXlsx(zip(book([
    { name: 'Визиты', file: 'sheet7.xml', rows: MAIN_ROWS },
    { name: 'Прочее', file: 'sheet1.xml', rows: other },
  ])));
  assert.equal(rows[1][0], 'Анна Иванова');
});

test('readXlsx: файл без сжатия', async () => {
  const rows = await readXlsx(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }]), { deflate: false }));
  assert.equal(rows.length, 3);
});

test('readXlsx: мусор вместо файла', async () => {
  await assert.rejects(readXlsx(new Uint8Array([0x50, 0x4b, 1, 2, 3, 4, 5, 6]).buffer), /повреждён|XLSX/);
});

test('decodeText: UTF-8, Windows-1251, UTF-16', () => {
  const ab = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  assert.equal(decodeText(ab(Buffer.from('Клиент;Дата', 'utf8'))), 'Клиент;Дата');
  // «Клиент» в Windows-1251
  assert.equal(decodeText(ab(Buffer.from([0xca, 0xeb, 0xe8, 0xe5, 0xed, 0xf2]))), 'Клиент');
  assert.equal(decodeText(ab(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Клиент', 'utf16le')]))).replace('﻿', ''), 'Клиент');
});

test('readTable: CSV, XLSX и отказ для старого .xls', async () => {
  const csv = Buffer.from('Клиент;Дата\r\nАнна;01.11.2026\r\n', 'utf8');
  assert.deepEqual(await readTable(csv.buffer.slice(csv.byteOffset, csv.byteOffset + csv.length)), [['Клиент', 'Дата'], ['Анна', '01.11.2026']]);
  const xlsx = await readTable(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }])));
  assert.equal(xlsx[0][0], 'Клиент');
  await assert.rejects(readTable(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]).buffer), /\.xls/);
});

test('readXlsx: длинные числа не теряют цифр, несуществующий символ не роняет разбор', async () => {
  const rows = await readXlsx(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows:
    '<row r="1"><c r="A1"><v>89991234567123</v></c><c r="B1" t="inlineStr"><is><t>a&#x110000;b&#1087;</t></is></c></row>' }])));
  assert.equal(rows[0][0], '89991234567123');
  assert.equal(rows[0][1], 'a\ufffdbп');
});

const sheetXml = (rows) => `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`;
const textRow = (t) => `<row r="1"><c r="A1" t="inlineStr"><is><t>${t}</t></is></c></row>`;
const toAb = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);

test('readXlsx: скрытые листы пропускаются', async () => {
  const files = book([
    { name: 'Скрытый', file: 'sheet1.xml', rows: MAIN_ROWS },
    { name: 'Видимый', file: 'sheet2.xml', rows: textRow('видимый') },
  ]);
  files['xl/workbook.xml'] = files['xl/workbook.xml'].replace('name="Скрытый"', 'name="Скрытый" state="hidden"');
  assert.deepEqual(await readXlsx(zip(files)), [['видимый']]);
  files['xl/workbook.xml'] = files['xl/workbook.xml'].replace('state="hidden"', 'state="veryHidden"');
  assert.deepEqual(await readXlsx(zip(files)), [['видимый']]);
});

test('readXlsx: сводка без дат пропускается, берётся лист с датами', async () => {
  const rows = await readXlsx(zip(book([
    { name: 'Сводка', file: 'sheet1.xml', rows: textRow('Итого') },
    { name: 'Визиты', file: 'sheet2.xml', rows: MAIN_ROWS },
  ])));
  assert.equal(rows[1][0], 'Анна Иванова');
});

test('readXlsx: нет листа с датами — берётся первый видимый', async () => {
  const rows = await readXlsx(zip(book([
    { name: 'Один', file: 'sheet1.xml', rows: textRow('первый') },
    { name: 'Два', file: 'sheet2.xml', rows: textRow('второй') },
  ])));
  assert.deepEqual(rows, [['первый']]);
});

test('readXlsx: дата текстом тоже считается датой листа', async () => {
  const rows = await readXlsx(zip(book([
    { name: 'Сводка', file: 'sheet1.xml', rows: textRow('Итого') },
    { name: 'Визиты', file: 'sheet2.xml', rows: textRow('05.11.2026') },
  ])));
  assert.deepEqual(rows, [['05.11.2026']]);
});

test('readXlsx: битое сжатие даёт понятное сообщение', async () => {
  const files = book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }]);
  const buf = Buffer.from(zip(files));
  const at = buf.indexOf(Buffer.from('xl/worksheets/sheet1.xml')) + 'xl/worksheets/sheet1.xml'.length;
  for (let i = 0; i < 40; i++) buf[at + i] = 0xff;
  await assert.rejects(readXlsx(toAb(buf)), (e) => /Файл повреждён/.test(e.message) && /сохраните/.test(e.message));
});

test('readXlsx: без DecompressionStream просим CSV', async () => {
  const saved = globalThis.DecompressionStream;
  delete globalThis.DecompressionStream;
  try {
    await assert.rejects(readXlsx(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }]))), /не умеет читать XLSX.*CSV/);
  } finally {
    globalThis.DecompressionStream = saved;
  }
});

test('readXlsx: zip64 даёт совет сохранить как CSV', async () => {
  const buf = Buffer.from(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows: MAIN_ROWS }])));
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  buf.writeUInt16LE(0xffff, eocd + 10);
  buf.writeUInt32LE(0xffffffff, eocd + 16);
  await assert.rejects(readXlsx(toAb(buf)), /слишком большой.*CSV/);
});

test('readXlsx: книга без листов даёт понятное сообщение', async () => {
  await assert.rejects(readXlsx(zip({ 'xl/workbook.xml': '<workbook/>' })), /не нашлось ни одного листа/);
});

test('readXlsx: огромный лист обрывается по ходу распаковки', async () => {
  const pad = ' '.repeat(1 << 20);
  let rows = textRow('x');
  for (let i = 0; i < 200; i++) rows += pad;
  const files = book([{ name: 'Визиты', file: 'sheet1.xml', rows }]);
  await assert.rejects(readXlsx(zip(files)), (e) => /слишком большой/.test(e.message) && /CSV/.test(e.message));
});

test('readXlsx: пустая ячейка <v></v> остаётся пустой, а не нулём', async () => {
  const rows = await readXlsx(zip(book([{ name: 'Визиты', file: 'sheet1.xml', rows:
    '<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1"><v></v></c><c r="C1" s="1"><v></v></c></row>' }])));
  assert.deepEqual(rows, [['a', '', '']]);
});

test('decodeText: UTF-16BE с BOM и UTF-16 без BOM', () => {
  const be = (s) => Buffer.from(s, 'utf16le').swap16();
  assert.equal(decodeText(toAb(Buffer.concat([Buffer.from([0xfe, 0xff]), be('Клиент;Дата')]))), 'Клиент;Дата');
  assert.equal(decodeText(toAb(be('Клиент;Дата'))), 'Клиент;Дата');
  assert.equal(decodeText(toAb(Buffer.from('Client;Date', 'utf16le'))), 'Client;Date');
  assert.equal(decodeText(toAb(be('Client;Date'))), 'Client;Date');
});

test('decodeText: UTF-8 с BOM читается без лишнего символа', () => {
  assert.equal(decodeText(toAb(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Клиент')]))), 'Клиент');
});
