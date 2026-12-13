// Чтение файлов в браузере без зависимостей: XLSX (zip + XML) и текст в UTF-8 / Windows-1251.
import { parseDate, parseDelimited } from './core.js';

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// ---------- zip ----------

// Предел распакованной части: 300 тысяч строк занимают около 40 МБ, 150 МБ оставляет запас вчетверо, а вкладка телефона держит такую строку.
const MAX_PART = 150 * 1024 * 1024;
const MSG_BROKEN = 'Файл повреждён. Откройте его в Excel и сохраните заново как XLSX или CSV.';
const MSG_HUGE = 'Файл слишком большой для чтения здесь. Сохраните таблицу как CSV или выгрузите период поменьше и загрузите снова.';

class FileError extends Error {}

function zipEntries(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new FileError('Файл повреждён или это не XLSX.');
  if (u16(bytes, eocd + 10) === 0xffff || u32(bytes, eocd + 12) === 0xffffffff || u32(bytes, eocd + 16) === 0xffffffff) throw new FileError(MSG_HUGE);
  const entries = new Map();
  let p = u32(bytes, eocd + 16);
  for (let n = u16(bytes, eocd + 10); n > 0 && u32(bytes, p) === 0x02014b50; n--) {
    const nameLen = u16(bytes, p + 28);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const size = u32(bytes, p + 20);
    const offset = u32(bytes, p + 42);
    if (size === 0xffffffff || offset === 0xffffffff) throw new FileError(MSG_HUGE);
    entries.set(name, { method: u16(bytes, p + 10), size, offset });
    p += 46 + nameLen + u16(bytes, p + 30) + u16(bytes, p + 32);
  }
  return entries;
}

// Распаковывает кусками и обрывает чтение, как только текст перерос предел.
async function inflateText(data) {
  if (typeof DecompressionStream === 'undefined') throw new FileError('Этот браузер не умеет читать XLSX. Сохраните таблицу как CSV и загрузите её.');
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_PART) {
      reader.cancel().catch(() => {});
      throw new FileError(MSG_HUGE);
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return parts.join('');
}

async function readEntry(bytes, entry) {
  if (!entry) return null;
  const start = entry.offset + 30 + u16(bytes, entry.offset + 26) + u16(bytes, entry.offset + 28);
  const data = bytes.subarray(start, start + entry.size);
  let text;
  if (entry.method === 8) text = await inflateText(data);
  else if (entry.method !== 0) throw new FileError('Неизвестный способ сжатия в файле.');
  else if (data.length > MAX_PART) throw new FileError(MSG_HUGE);
  else text = new TextDecoder().decode(data);
  // префиксы пространств имён (<x:row>) убираем, чтобы разбор был один
  return text.replace(/<(\/?)[A-Za-z][\w]*:/g, '<$1');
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

// Пути видимых листов в порядке книги; если книга не разобралась, все листы по имени файла.
function sheetPaths(workbook, rels, entries) {
  const relById = new Map(elements(rels ?? '', 'Relationship').map((r) => [attr(r.attrs, 'Id'), attr(r.attrs, 'Target')]));
  const all = elements(workbook ?? '', 'sheet').map((sh) => {
    const target = relById.get(attr(sh.attrs, '(?:\\w+:)?id'));
    const path = target && (target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    return { path, hidden: /^(hidden|veryHidden)$/i.test(attr(sh.attrs, 'state') ?? '') };
  }).filter((x) => entries.has(x.path));
  const visible = all.filter((x) => !x.hidden);
  const found = (visible.length ? visible : all).map((x) => x.path);
  if (found.length) return found;
  return [...entries.keys()].filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort((a, b) => a.length - b.length || a.localeCompare(b));
}

const DATE_SCAN_ROWS = 50;

// Строки листа; maxRows нужен, чтобы быстро посмотреть только начало.
function parseSheet(sheet, { shared, isDate, date1904 }, maxRows = Infinity) {
  const rows = [];
  for (const row of elements(sheet, 'row')) {
    if (rows.length >= maxRows) break;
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
      else if (raw === undefined || raw.trim() === '') value = '';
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

// Начало xml листа: первые n строк, чтобы не разбирать весь лист ради проверки.
function headOfSheet(xml, n) {
  const re = /<row[\s>]/g;
  for (let i = 0; i <= n; i++) if (!re.exec(xml)) return xml;
  return xml.slice(0, re.lastIndex);
}

const hasDate = (rows) => rows.some((r) => r.some((v) => v && parseDate(v) !== null));

// Первый видимый лист с датами (иначе первый видимый) → строки; даты в виде ДД.ММ.ГГГГ.
export async function readXlsx(buffer) {
  try {
    return await readFirstSheet(new Uint8Array(buffer));
  } catch (e) {
    if (e instanceof FileError) throw e;
    throw new FileError(MSG_BROKEN);
  }
}

async function readFirstSheet(bytes) {
  const entries = zipEntries(bytes);
  const read = (name) => readEntry(bytes, entries.get(name));
  const workbook = await read('xl/workbook.xml');
  const paths = sheetPaths(workbook, await read('xl/_rels/workbook.xml.rels'), entries);
  if (!paths.length) throw new FileError('В файле не нашлось ни одного листа.');
  const ctx = {
    shared: elements((await read('xl/sharedStrings.xml')) ?? '', 'si').map((si) => richText(si.inner)),
    isDate: dateStyles(await read('xl/styles.xml')),
    date1904: /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook ?? ''),
  };
  const first = await read(paths[0]);
  if (paths.length === 1) return parseSheet(first, ctx);
  if (hasDate(parseSheet(headOfSheet(first, DATE_SCAN_ROWS), ctx, DATE_SCAN_ROWS))) return parseSheet(first, ctx);
  for (const path of paths.slice(1)) {
    const sheet = await read(path);
    if (hasDate(parseSheet(headOfSheet(sheet, DATE_SCAN_ROWS), ctx, DATE_SCAN_ROWS))) return parseSheet(sheet, ctx);
  }
  return parseSheet(first, ctx);
}

// Байты меняем местами сами: utf-16be есть не во всех сборках TextDecoder.
function decodeUtf16be(bytes) {
  const swapped = new Uint8Array(bytes.length - (bytes.length % 2));
  for (let i = 0; i < swapped.length; i += 2) {
    swapped[i] = bytes[i + 1];
    swapped[i + 1] = bytes[i];
  }
  return new TextDecoder('utf-16le').decode(swapped);
}

// Excel в России часто сохраняет CSV в Windows-1251: пробуем UTF-8, при ошибке откатываемся.
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decodeUtf16be(bytes);
  // в UTF-8 и Windows-1251 нулевых байтов нет; в UTF-16 они стоят на месте старшего байта латиницы и знаков
  let even = 0;
  let odd = 0;
  for (let i = 0; i < Math.min(bytes.length, 64); i++) if (bytes[i] === 0) (i % 2 ? odd++ : even++);
  if (even + odd > 0) return even > odd ? decodeUtf16be(bytes) : new TextDecoder('utf-16le').decode(bytes);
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
