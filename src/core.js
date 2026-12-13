// Расчёт «Кто пропал»: чистые функции без DOM. Даты — номер дня от 1970-01-01 (UTC), чтобы не зависеть от часового пояса.

export const STATUS = { ok: 'ok', due: 'due', risk: 'risk', lost: 'lost', booked: 'booked', unknown: 'unknown' };
export const RISK_FROM = 1.5;
export const LOST_FROM = 2;
export const MIN_CLIENTS = 30;

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

// ---------- разбор текста ----------

// Разделитель — самое частое ненулевое число вхождений по строкам, где он есть: титулы и пустые строки не мешают.
function detectDelimiter(src) {
  const lines = src.split('\n').filter((l) => l.trim()).slice(0, 10);
  let best = '\t';
  let bestLines = 0;
  let bestCount = 0;
  for (const d of ['\t', ';', ',']) {
    const freq = new Map();
    for (const l of lines) {
      const n = l.split(d).length - 1;
      if (n) freq.set(n, (freq.get(n) || 0) + 1);
    }
    for (const [n, k] of freq) {
      if (k > bestLines || (k === bestLines && n > bestCount)) { best = d; bestLines = k; bestCount = n; }
    }
  }
  return best;
}

export function parseDelimited(text) {
  let src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  // Excel пишет первой строкой `sep=;` — это не данные
  const sep = src.match(/^sep=(.)\n/i);
  if (sep) src = src.slice(sep[0].length);
  const delim = sep ? sep[1] : detectDelimiter(src);
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let noClosing = false; // нашлась незакрытая кавычка: дальше они обычные символы, иначе она съест весь остаток
  const opens = (from) => {
    for (let k = from + 1; k < src.length; k++) {
      if (src[k] !== '"') continue;
      if (src[k + 1] !== '"') return true;
      k++;
    }
    noClosing = true;
    return false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell.trim() === '' && !noClosing && opens(i)) { quoted = true; cell = ''; }
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

function dayFromYMD(y, m, d) {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const t = Date.UTC(y, m - 1, d);
  return new Date(t).getUTCDate() === d ? Math.round(t / 86400000) : null;
}

export function parseDate(value) {
  if (value instanceof Date) return Math.floor((value.getTime() - value.getTimezoneOffset() * 60000) / 86400000);
  const s = String(value ?? '').trim().toLowerCase();
  let m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/);
  if (m) return dayFromYMD(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/);
  if (m) {
    let d = +m[1];
    let mon = +m[2];
    if (mon > 12 && d <= 12) [d, mon] = [mon, d]; // американский порядок MM/DD
    return dayFromYMD(+m[3], mon, d);
  }
  m = s.match(/^(\d{1,2})\s+([а-яё]+)\.?\s+(\d{4})/);
  if (m) {
    const mon = MONTHS.findIndex((p) => m[2].startsWith(p));
    // «ма» совпадает и с мартом, и с маем: март ловится раньше по «мар»
    return mon < 0 ? null : dayFromYMD(+m[3], mon + 1, +m[1]);
  }
  return null;
}

export function parseAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  let s = String(value ?? '').replace(/[\s  ]/g, '').replace(/(руб\.?|р\.|₽|rub|сом\.?|смн|\$|€)/gi, '');
  if (!/^-?\d[\d.,]*$/.test(s)) return null;
  const sign = s[0] === '-' ? '-' : '';
  s = s.replace(/^-/, '');
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const head = s.slice(0, last);
  const tail = s.slice(last + 1);
  const groups = (sep) => new RegExp(`^[1-9]\\d{0,2}(\\${sep}\\d{3})+$`).test(s);
  if (/[.,]/.test(head)) {
    // Разделители разные: последний десятичный. Одинаковые: это тысячи.
    if (head.includes(s[last] === ',' ? '.' : ',')) s = head.replace(/[.,]/g, '') + '.' + tail;
    else if (groups(s[last])) s = s.replace(/[.,]/g, '');
    else return null;
  } else if (last >= 0) {
    // «2,400» — это тысячи: сумм с тремя знаками после запятой не бывает.
    s = groups(s[last]) ? s.replace(/[.,]/g, '') : s.replace(',', '.');
  }
  s = sign + s;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function formatDay(day) {
  const d = new Date(day * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
}

export function todayDay(now = new Date()) {
  return Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
}

// ---------- определение колонок ----------

const HEADER_RULES = [
  ['phone', /телефон|phone|^тел\.?$|моб/i],
  ['status', /статус|status/i],
  ['date', /дата|date|^день$|время визита/i],
  ['amount', /сумм|стоимост|оплач|цена|итог|выручк|чек|amount|total|price|paid/i],
  ['service', /услуг|service|процедур|наименован|товар/i],
  ['client', /клиент|фио|ф\.и\.о|фамили|имя|посетител|гость|покупател|пациент|client|customer|name/i],
];
// Если подходящих заголовков несколько, берём тот, что точнее: «Дата визита», а не «Дата создания записи».
const PREFER = { date: /визит|сеанс|посещ|оказан|visit/i, client: /клиент|client|customer/i };
const SKIP = { date: /созда|рожд|измен|created|birth/i, client: /сотрудник|мастер|специалист|администратор|услуг|staff|employee/i };
// «Фамилия» + «Имя» (+ «Отчество») в соседних колонках: клиентом считается «Фамилия», имя доклеивает buildVisits
const GIVEN = /^(имя|отчество)(\s+клиента)?$/i;
const givenCols = (header, client) => (header && /фамили/i.test(header[client] ?? '')
  ? header.map((h, i) => (GIVEN.test(h) ? i : -1)).filter((i) => i >= 0) : []);
const PHONE = /^\+?[\d\s()\-]{10,18}$/;

// Дата визита, а не «01.03 - 31.03» или «дата и текст»: после даты допустимо только время
const isVisitDate = (c) => parseDate(c) !== null
  && /^[\d./-]+$|^\d{1,2}\s+[а-яё]+\.?\s+\d{4}$/i.test(c.trim().toLowerCase().replace(/[t\s]\d{1,2}:\d{2}.*$/, '').replace(/\s*г\.?$/, ''));

const isPhone = (c) => PHONE.test(c) && c.replace(/\D/g, '').length >= 10 && parseDate(c) === null;

const roleOf = (h) => HEADER_RULES.find(([, re]) => re.test(h))?.[0];
const headerRoles = (r) => (r.some(isVisitDate) ? 0 : new Set(r.map(roleOf).filter(Boolean)).size);

// Заголовок ищем по названиям колонок среди первых строк, титулы над ним не мешают; без него — первая строка с датой.
// Возвращает индексы колонок (или -1).
export function detectColumns(rows) {
  const map = { client: -1, date: -1, amount: -1, service: -1, phone: -1, status: -1 };
  // из похожих строк берём ту, где названий больше: титул «Клиенты, дата выгрузки …» не должен победить настоящую шапку
  let found = -1;
  let most = 1;
  rows.slice(0, Math.min(10, rows.length - 1)).forEach((r, i) => {
    const n = headerRoles(r);
    if (n > most) { found = i; most = n; }
  });
  let start = found + 1;
  let header = found >= 0 ? rows[found] : null;
  if (found < 0) {
    start = rows.findIndex((r) => r.filter((c) => c !== '').length >= 2 && r.some(isVisitDate));
    if (start < 0) return { map, dataStart: 0, header: null };
    header = start > 0 && !rows[start - 1].some(isVisitDate) ? rows[start - 1] : null;
  }
  const sample = rows.slice(start, start + 60);
  const width = Math.max(...sample.map((r) => r.length), header ? header.length : 0);
  const taken = new Set();
  const take = (role, i) => { map[role] = i; taken.add(i); };

  if (header) {
    for (const [role, re] of HEADER_RULES) {
      const hits = header.map((h, i) => (re.test(h) && !taken.has(i) && !SKIP[role]?.test(h) ? i : -1)).filter((i) => i >= 0);
      const surname = role === 'client' ? hits.find((i) => /фамили/i.test(header[i])) : undefined;
      if (hits.length) take(role, surname ?? hits.find((i) => PREFER[role]?.test(header[i])) ?? hits[0]);
    }
    for (const i of givenCols(header, map.client)) taken.add(i);
  }

  const stats = [];
  for (let i = 0; i < width; i++) {
    const cells = sample.map((r) => r[i] ?? '').filter((c) => c !== '');
    const share = (fn) => (cells.length ? cells.filter(fn).length / cells.length : 0);
    stats.push({
      i,
      filled: cells.length / sample.length,
      date: share((c) => parseDate(c) !== null),
      phone: share(isPhone),
      number: share((c) => parseAmount(c) !== null && !isPhone(c)),
      distinct: new Set(cells).size / (cells.length || 1),
    });
  }
  const pick = (role, score) => {
    if (map[role] >= 0) return;
    const best = stats.filter((s) => !taken.has(s.i)).map((s) => [score(s), s.i]).sort((a, b) => b[0] - a[0])[0];
    if (best && best[0] > 0.5) take(role, best[1]);
  };
  pick('date', (s) => s.date);
  pick('phone', (s) => s.phone);
  pick('amount', (s) => s.number);
  const text = (s) => (s.date < 0.2 && s.number < 0.2 && s.phone < 0.2 ? s.filled : 0);
  // имён обычно больше, чем разных услуг: клиент — самая «разнообразная» текстовая колонка
  pick('client', (s) => text(s) * (0.5 + s.distinct));
  pick('service', (s) => text(s));
  return { map, dataStart: start, header };
}

const CANCELLED = /отмен|не\s*приш|неявк|удал|cancel|no.?show|^-1$/i; // -1 — «не пришёл» в YCLIENTS

export function normalizeKey(name) {
  return name.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

// Тёзки различаются по телефону. Визит без телефона относим к тёзке с номером, если он один.
export function resolveKeys(visits) {
  const tail = (v) => { const d = String(v.phone ?? '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };
  const phones = new Map();
  for (const v of visits) {
    const name = normalizeKey(v.client);
    if (!phones.has(name)) phones.set(name, new Set());
    if (tail(v)) phones.get(name).add(tail(v));
  }
  return visits.map((v) => {
    const name = normalizeKey(v.client);
    const known = [...phones.get(name)];
    const phone = tail(v) || (known.length === 1 ? known[0] : '');
    return { ...v, key: phone ? `${name} ${phone}` : name };
  });
}

export function buildVisits(rows, map, dataStart = 0) {
  const visits = [];
  const skipped = { noDate: 0, noClient: 0, cancelled: 0 };
  const given = givenCols(dataStart > 0 ? rows[dataStart - 1] : null, map.client);
  for (const r of rows.slice(dataStart)) {
    const cell = (i) => (i >= 0 ? r[i] ?? '' : '');
    const client = [cell(map.client), ...given.map(cell)].filter(Boolean).join(' ');
    const day = parseDate(cell(map.date));
    if (!client) { skipped.noClient++; continue; }
    if (day === null) { skipped.noDate++; continue; }
    if (CANCELLED.test(cell(map.status))) { skipped.cancelled++; continue; }
    visits.push({
      client,
      day,
      amount: parseAmount(cell(map.amount)),
      service: cell(map.service),
      phone: cell(map.phone),
    });
  }
  return { visits: resolveKeys(visits), skipped };
}

// ---------- расчёт ----------

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};
const uniqueDays = (visits) => [...new Set(visits.map((v) => v.day))].sort((a, b) => a - b);

// Средний из трёх последних промежутков; меньше трёх визитов — своего интервала нет.
function ownInterval(days) {
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, i) => d - days[i]).slice(-3);
  return Math.max(1, Math.round(mean(gaps)));
}

function mostFrequent(values) {
  const count = new Map();
  for (const v of values) if (v) count.set(v, (count.get(v) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

// fallbackInterval — «обычный» промежуток от пользователя, если по базе его не посчитать.
export function analyze(allVisits, { today = todayDay(), fallbackInterval = null } = {}) {
  const groups = new Map();
  for (const v of allVisits) {
    if (!groups.has(v.key)) groups.set(v.key, []);
    groups.get(v.key).push(v);
  }

  const clients = [];
  for (const [key, list] of groups) {
    const past = list.filter((v) => v.day <= today);
    if (!past.length) continue; // клиент только с будущей записью — в базе ещё не был
    const days = uniqueDays(past);
    const service = mostFrequent(past.map((v) => v.service));
    const serviceDays = uniqueDays(past.filter((v) => v.service === service));
    // строка файла может быть услугой, а не визитом: чек считаем по сумме за день
    const perDay = new Map();
    let total = 0;
    for (const v of past) {
      if (!(v.amount > 0)) continue;
      perDay.set(v.day, (perDay.get(v.day) || 0) + v.amount);
      total += v.amount;
    }
    const lastVisit = past.reduce((a, b) => (b.day >= a.day ? b : a));
    clients.push({
      key,
      name: lastVisit.client,
      phone: past.map((v) => v.phone).filter(Boolean).pop() || '',
      visits: days.length,
      days,
      first: days[0],
      second: days[1] ?? null,
      last: days[days.length - 1],
      daysSince: today - days[days.length - 1],
      service,
      lastService: lastVisit.service,
      avgCheck: perDay.size ? Math.round(total / perDay.size) : null,
      total,
      interval: (service && ownInterval(serviceDays)) || ownInterval(days),
      intervalSource: 'own',
      booked: list.some((v) => v.day > today),
    });
  }

  const own = clients.map((c) => c.interval).filter(Boolean);
  const baseInterval = own.length >= 5 ? Math.round(median(own)) : fallbackInterval;
  const byService = new Map();
  for (const c of clients) {
    if (!c.interval || !c.service) continue;
    if (byService.has(c.service)) byService.get(c.service).push(c.interval);
    else byService.set(c.service, [c.interval]);
  }
  const counts = { ok: 0, due: 0, risk: 0, lost: 0, booked: 0, unknown: 0 };
  const money = { ok: 0, due: 0, risk: 0, lost: 0, booked: 0, unknown: 0 };

  for (const c of clients) {
    if (!c.interval) {
      const same = byService.get(c.service) ?? [];
      const typical = same.length >= 3;
      c.interval = typical ? Math.round(median(same)) : baseInterval;
      c.intervalSource = typical ? 'service' : 'base';
    }
    c.ratio = c.interval ? c.daysSince / c.interval : null;
    c.status = c.booked ? STATUS.booked
      : c.ratio === null ? STATUS.unknown
      : c.ratio >= LOST_FROM ? STATUS.lost
      : c.ratio >= RISK_FROM ? STATUS.risk
      : c.ratio >= 1 ? STATUS.due
      : STATUS.ok;
    counts[c.status]++;
    money[c.status] += c.avgCheck || 0;
  }

  // Возврат на второй визит: считаем только тех, у кого окно уже истекло
  const windowDays = Math.max(90, (baseInterval || 0) * 2);
  const eligible = clients.filter((c) => today - c.first >= windowDays);
  const returned = eligible.filter((c) => c.second !== null && c.second - c.first <= windowDays);
  let from = null;
  let to = null;
  for (const c of clients) {
    if (from === null || c.first < from) from = c.first;
    if (to === null || c.last > to) to = c.last;
  }

  return {
    today,
    clients,
    summary: {
      clients: clients.length,
      visits: clients.reduce((s, c) => s + c.visits, 0),
      from,
      to,
      counts,
      money,
      hasMoney: clients.some((c) => c.avgCheck),
      baseInterval,
      withOwnInterval: own.length,
      singles: clients.filter((c) => c.visits === 1).length,
      secondVisit: { windowDays, eligible: eligible.length, returned: returned.length, rate: eligible.length ? returned.length / eligible.length : null },
      tooSmall: clients.length < MIN_CLIENTS,
    },
  };
}

// Быстрый режим: сценарий на собственных цифрах, не прогноз.
export function quickScenario({ newPerMonth, returnedPerMonth, avgCheck, visitsPerYear, targetRate }) {
  const rate = newPerMonth > 0 ? returnedPerMonth / newPerMonth : 0;
  const extraClients = Math.max(0, newPerMonth * (targetRate - rate));
  const perClientYear = avgCheck * visitsPerYear;
  return {
    rate,
    lostPerMonth: Math.max(0, newPerMonth - returnedPerMonth),
    extraClients,
    extraPerCohort: extraClients * perClientYear,
    extraPerYear: extraClients * perClientYear * 12,
  };
}

// Контрольная группа: детерминированно по имени, чтобы состав не менялся между загрузками.
export function inControlGroup(key, sharePercent) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % 100 < sharePercent;
}

const NEEDS_MESSAGE = new Set([STATUS.due, STATUS.risk, STATUS.lost]);

// Снимок списка для будущей сверки: кому пишем и кого оставили для сравнения.
export function makeSnapshot(clients, today, sharePercent) {
  const keys = clients.filter((c) => NEEDS_MESSAGE.has(c.status)).map((c) => c.key);
  return {
    day: today,
    test: keys.filter((k) => !inControlGroup(k, sharePercent)),
    control: keys.filter((k) => inControlGroup(k, sharePercent)),
  };
}

// Сверка с сохранённым списком: кто пришёл после даты снимка в группе «писали» и в контрольной.
export function compareGroups(snapshot, visits, today) {
  const came = new Set(visits.filter((v) => v.day > snapshot.day && v.day <= today).map((v) => v.key));
  const part = (keys) => ({ total: keys.length, returned: keys.filter((k) => came.has(k)).length });
  return { days: today - snapshot.day, test: part(snapshot.test), control: part(snapshot.control) };
}

// Номер для ссылок tel:, t.me, wa.me. Российские 8XXXXXXXXXX и XXXXXXXXXX приводим к +7.
export function phoneForLink(phone) {
  const d = String(phone ?? '').replace(/\s*(?:доб|вн|ext|x|#)[\s\S]*$/i, '').replace(/\D/g, ''); // без добавочного
  if (d.length === 11 && d[0] === '8') return `+7${d.slice(1)}`;
  if (d.length === 10 && d[0] === '9') return `+7${d}`;
  return d.length >= 11 && d.length <= 15 ? `+${d}` : '';
}

// Чем личный ритм отличается от правила «не был N дней — потерян».
export function compareThreshold(clients, days) {
  return {
    unseen: clients.filter((c) => (c.status === STATUS.risk || c.status === STATUS.lost) && c.daysSince < days).length,
    falseAlarm: clients.filter((c) => c.status === STATUS.ok && c.daysSince >= days).length,
  };
}

// Движение за период: кто пропал и кто из опаздывавших пришёл. null — история короче четырёх периодов.
export function recentChange(visits, { today, fallbackInterval = null, period = 30 }) {
  const before = visits.filter((v) => v.day <= today - period);
  const earliest = before.reduce((m, v) => Math.min(m, v.day), Infinity);
  if (!before.length || today - earliest < period * 4) return null;
  const then = analyze(before, { today: today - period, fallbackInterval });
  const now = new Map(analyze(visits, { today, fallbackInterval }).clients.map((c) => [c.key, c]));
  return {
    newlyLost: then.clients.filter((c) => c.status !== STATUS.lost && now.get(c.key)?.status === STATUS.lost).length,
    cameBack: then.clients.filter((c) => (c.status === STATUS.risk || c.status === STATUS.lost) && now.get(c.key).last > today - period).length,
  };
}

// ---------- тексты ----------

export function plural(n, [one, few, many]) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b === 1) return one;
  return b >= 2 && b <= 4 ? few : many;
}

function unit(days) {
  if (days < 14) return [days, ['день', 'дня', 'дней'], 'день'];
  if (days < 60) return [Math.round(days / 7), ['неделя', 'недели', 'недель'], 'неделю'];
  return [Math.round(days / 30), ['месяц', 'месяца', 'месяцев'], 'месяц'];
}

// «5 недель», «2 месяца»
export function humanDays(days) {
  const [n, forms] = unit(days);
  return `${n} ${plural(n, forms)}`;
}

// «раз в 5 недель», «раз в месяц»
export function everyPhrase(days) {
  if (days === 7) return 'раз в неделю';
  const [n, forms, accusative] = unit(days);
  return n === 1 ? `раз в ${accusative}` : `раз в ${n} ${plural(n, forms)}`;
}

// Имена, которые по окончанию похожи на фамилии.
const NAMES = new Set(('марина ирина екатерина алина полина кристина христина ева лев константин валентин валентина карина галина арина нина дина регина '
  + 'ангелина альбина сабина эвелина антонина мадина амина зарина янина фаина альвина элина каролина аделина каталина жасмина розалина эльвина алевтина '
  + 'амин ясин айдын эмин рамин дарина рина катерина александрина георгина вениамин мартин демьян лукьян севастьян ян марко данко').split(' '));

const SURNAME = /(ов|ова|ев|ева|ёв|ёва|ин|ина|ын|ына|ский|ская|цкий|цкая|ко|ян|дзе|швили|ук|юк|ич|вна|чна|оглы|кызы|зода)$/i;

// «АННА-МАРИЯ» → «Анна-Мария»
const properCase = (w) => (w === w.toUpperCase() && w !== w.toLowerCase()
  ? w.toLowerCase().replace(/(^|-)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : w);

export function firstName(full) {
  const words = full.replace(/[^\p{L}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1);
  return properCase(words.find((w) => !SURNAME.test(w) || NAMES.has(w.toLowerCase().replace(/ё/g, 'е'))) || words[0] || full.trim());
}

export function messages(client) {
  const name = firstName(client.name);
  const since = humanDays(client.daysSince);
  const habit = client.intervalSource === 'own'
    ? `Обычно вы бываете у нас примерно ${everyPhrase(client.interval)}, а с прошлого визита — уже ${since}.`
    : `С вашего визита прошло уже ${since}.`;
  const what = client.service ? ` на услугу «${client.service}»` : '';
  return [
    {
      id: 'timing',
      title: 'Напомнить по сроку',
      text: `${name}, здравствуйте! ${habit} Подобрать вам удобное время${what}?`,
    },
    {
      id: 'feedback',
      title: 'Спросить, что не так',
      text: `${name}, здравствуйте! Давно вас не видели и хотим спросить честно: всё ли понравилось в прошлый раз? Если что-то было не так — напишите, пожалуйста, нам это правда важно.`,
    },
    {
      id: 'bonus',
      title: 'Позвать с бонусом',
      text: `${name}, здравствуйте! Давно вас не видели — будем рады снова. При записи до [дата] сделаем для вас [ваш бонус]. Какой день вам удобен?`,
    },
  ];
}
