// Чтение файлов в браузере без зависимостей: XLSX (zip + XML) и текст в UTF-8 / Windows-1251.
import { parseDelimited } from './core.js';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// ---------- zip ----------

function zipEntries(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Файл повреждён или это не XLSX.');
  const entries = new Map();
  let p = u32(bytes, eocd + 16);
  for (let n = u16(bytes, eocd + 10); n > 0 && u32(bytes, p) === 0x02014b50; n--) {
    const nameLen = u16(bytes, p + 28);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method: u16(bytes, p + 10), size: u32(bytes, p + 20), offset: u32(bytes, p + 42) });
    p += 46 + nameLen + u16(bytes, p + 30) + u16(bytes, p + 32);
  }
  return entries;
}

async function readEntry(bytes, entry) {
  if (!entry) return null;
  const start = entry.offset + 30 + u16(bytes, entry.offset + 26) + u16(bytes, entry.offset + 28);
  let data = bytes.subarray(start, start + entry.size);
  if (entry.method === 8) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    data = new Uint8Array(await new Response(stream).arrayBuffer());
  } else if (entry.method !== 0) throw new Error('Неизвестный способ сжатия в файле.');
  // префиксы пространств имён (<x:row>) убираем, чтобы разбор был один
  return new TextDecoder().decode(data).replace(/<(\/?)[A-Za-z][\w]*:/g, '<$1');
}

// ---------- xml ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const codePoint = (n) => (n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd');
const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => (
  e[0] === '#' ? codePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITIES[e.toLowerCase()]
));
const attr = (tag, name) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const elements = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g'))]
  .map((m) => ({ attrs: m[1], inner: m[2] ?? '' }));
const richText = (xml) => elements(xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''), 't').map((t) => decodeXml(t.inner)).join('');

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const isDateFormat = (code) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

// Для каждого стиля ячейки: показывает ли он число как дату.
function dateStyles(styles) {
  if (!styles) return [];
  const custom = new Map(elements(styles, 'numFmt').map((f) => [+attr(f.attrs, 'numFmtId'), decodeXml(attr(f.attrs, 'formatCode') ?? '')]));
  const xfs = elements(styles, 'cellXfs')[0]?.inner ?? '';
  return elements(xfs, 'xf').map((x) => {
    const id = +(attr(x.attrs, 'numFmtId') ?? 0);
    return custom.has(id) ? isDateFormat(custom.get(id)) : BUILTIN_DATE.has(id);
  });
}

function serialToDate(serial, date1904) {
  const d = new Date((Math.floor(serial) - 25569 + (date1904 ? 1462 : 0)) * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

function columnIndex(ref) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + c - 64;
  }
  return n - 1;
}

function sheetPath(workbook, rels, entries) {
  const id = attr(elements(workbook ?? '', 'sheet')[0]?.attrs ?? '', '(?:\\w+:)?id');
  const rel = elements(rels ?? '', 'Relationship').find((r) => attr(r.attrs, 'Id') === id);
  const target = rel && attr(rel.attrs, 'Target');
  if (target) {
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    if (entries.has(path)) return path;
  }
  return [...entries.keys()].filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
}

// Первый лист книги → строки из строковых ячеек, даты в виде ДД.ММ.ГГГГ.
export async function readXlsx(buffer) {
  const bytes = new Uint8Array(buffer);
  const entries = zipEntries(bytes);
  const read = (name) => readEntry(bytes, entries.get(name));
  const workbook = await read('xl/workbook.xml');
  const path = sheetPath(workbook, await read('xl/_rels/workbook.xml.rels'), entries);
  if (!path) throw new Error('В файле не нашлось ни одного листа.');
  const sheet = await read(path);
  const shared = elements((await read('xl/sharedStrings.xml')) ?? '', 'si').map((si) => richText(si.inner));
  const isDate = dateStyles(await read('xl/styles.xml'));
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook ?? '');

  const rows = [];
  for (const row of elements(sheet, 'row')) {
    const cells = [];
    let next = 0;
    for (const c of elements(row.inner, 'c')) {
      const ref = attr(c.attrs, 'r');
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      const type = attr(c.attrs, 't');
      const raw = c.inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 'inlineStr') value = richText(c.inner);
      else if (raw === undefined) value = '';
      else if (type === 's') value = shared[+raw] ?? '';
      else if (type === 'str' || type === 'e' || type === 'd' || type === 'b') value = decodeXml(raw);
      else {
        const n = Number(raw);
        value = isDate[+(attr(c.attrs, 's') ?? -1)] && n >= 1 ? serialToDate(n, date1904) : String(+n.toPrecision(15));
      }
      cells[col] = value.trim();
    }
    const filled = Array.from(cells, (v) => v ?? '');
    if (filled.some((v) => v !== '')) rows.push(filled);
  }
  return rows;
}

// Excel в России часто сохраняет CSV в Windows-1251: пробуем UTF-8, при ошибке откатываемся.
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

export async function readTable(buffer) {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head[0] === 0x50 && head[1] === 0x4b) return readXlsx(buffer);
  if (head[0] === 0xd0 && head[1] === 0xcf) {
    throw new Error('Это старый формат .xls. Откройте файл в Excel и сохраните как .xlsx или CSV — и загрузите снова.');
  }
  return parseDelimited(decodeText(buffer));
}
