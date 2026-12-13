import {
  parseDelimited, parseDate, detectColumns, buildVisits, resolveKeys, analyze, todayDay, formatDay,
  makeSnapshot, inControlGroup, compareGroups, compareThreshold, recentChange, STATUS, MIN_CLIENTS,
} from '../src/core.js';
import { readTable } from '../src/files.js';
import { demoRows } from '../src/demo.js';
import { cardText, encodeCounts, toTsv } from '../src/share.js';
import * as view from './view.js';
import { initTelegram, showBack, haptic, openLink, openBot, botName, wantsDemo } from './telegram.js';

const $ = (id) => document.getElementById(id);
const PAGE = 50;
const HOLD_PERCENT = 15;
const SNAPSHOT_KEY = 'kto-propal:snapshot';

const fresh = () => ({
  sources: [], isDemo: false, today: null, fallbackWeeks: 0, staleNote: '', todayManual: false,
  visits: [], skipped: {}, result: null,
  tab: 'list', filter: 'write', sort: 'delay', query: '', limit: PAGE,
  open: null, variant: 'timing', copied: new Set(), hold: false, threshold: 60, share: 10,
});
let state = fresh();

// ---------- загрузка ----------

const makeSource = (rows) => ({ rows, ...detectColumns(rows) });

let loadRun = 0;

async function loadFiles(files) {
  const run = ++loadRun;
  showError('');
  const sources = [];
  for (const file of files) {
    try {
      sources.push(makeSource(await readTable(await file.arrayBuffer())));
    } catch (e) {
      return run === loadRun && showError(`${file.name}: ${e.message}`);
    }
    if (run !== loadRun) return; // пока читали, выбрали другой файл
  }
  start(sources);
}

function start(sources, { isDemo = false } = {}) {
  if (!sources.some((s) => s.rows.some((r) => r.some((c) => parseDate(c) !== null)))) {
    return showError('Не нашлось ни одной даты. Нужна таблица, где в строке есть имя клиента и дата визита.');
  }
  state = { ...fresh(), sources, isDemo, hold: !isDemo && Boolean(readSnapshot()?.control.length) };
  collect();
  compute();
  $('start').hidden = true;
  $('result').hidden = false;
  showBack(true);
  scrollTo(0, 0);
  render();
}

function collect() {
  const all = [];
  const skipped = { noDate: 0, noClient: 0, cancelled: 0 };
  for (const [n, s] of state.sources.entries()) {
    const part = buildVisits(s.rows, s.map, s.dataStart);
    for (const k of Object.keys(skipped)) skipped[k] += part.skipped[k];
    for (const v of part.visits) all.push({ ...v, file: n });
  }
  // периоды соседних выгрузок могут пересекаться: повтор из другого файла пропускаем
  const owner = new Map();
  const visits = resolveKeys(all).filter((v) => {
    const id = [v.key, v.day, v.service, v.amount].join('|');
    if (!owner.has(id)) owner.set(id, v.file);
    return owner.get(id) === v.file;
  });
  Object.assign(state, { visits, skipped });
  if (!state.isDemo && !state.todayManual) useFileDateIfOld();
}

// Старая выгрузка не должна превращать всю базу в «пропавших».
function useFileDateIfOld() {
  Object.assign(state, { today: null, staleNote: '' });
  const now = todayDay();
  const past = state.visits.map((v) => v.day).filter((d) => d <= now);
  if (!past.length) return;
  const last = past.reduce((a, b) => Math.max(a, b));
  if (now - last > 14) {
    state.today = last;
    state.staleNote = `Последний визит в файле был ${formatDay(last)}, поэтому считаем на эту дату, а не на сегодня.`;
  }
}

function compute() {
  const today = state.today ?? todayDay();
  const fallbackInterval = state.fallbackWeeks ? state.fallbackWeeks * 7 : null;
  state.result = analyze(state.visits, { today, fallbackInterval });
  state.change = recentChange(state.visits, { today, fallbackInterval });
  const { counts, hasMoney } = state.result.summary;
  if (!hasMoney && state.sort === 'money') state.sort = 'delay';
  const filter = view.FILTERS.find((f) => f.id === state.filter);
  if (!filter.statuses.some((s) => counts[s])) {
    state.filter = view.FILTERS.find((f) => f.statuses.some((s) => counts[s]))?.id ?? 'write';
  }
}

function recompute() {
  collect();
  compute();
  Object.assign(state, { open: null, limit: PAGE });
  render();
}

function toStart() {
  state = fresh();
  $('result').hidden = true;
  $('start').hidden = false;
  $('file').value = '';
  showBack(false);
  scrollTo(0, 0);
}

function showError(text) {
  if (text && $('start').hidden) return toast(text);
  $('start-error').textContent = text;
  $('start-error').hidden = !text;
}

// ---------- снимок списка ----------

const isKeys = (a) => Array.isArray(a) && a.every((k) => typeof k === 'string');

function readSnapshot() {
  try {
    const s = JSON.parse(localStorage.getItem(SNAPSHOT_KEY));
    return Number.isInteger(s?.day) && isKeys(s.test) && isKeys(s.control) ? s : null;
  } catch {
    return null;
  }
}

function writeSnapshot(snapshot) {
  try {
    if (snapshot) localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
    else localStorage.removeItem(SNAPSHOT_KEY);
    return true;
  } catch {
    return false;
  }
}

function demoSnapshot() {
  const day = state.result.today - 30;
  return makeSnapshot(analyze(state.visits.filter((v) => v.day <= day), { today: day }).clients, day, HOLD_PERCENT);
}

// ---------- отрисовка ----------

function notes() {
  const { summary, clients } = state.result;
  const { map } = state.sources[0];
  const items = [];
  if (map.client < 0 || map.date < 0) items.push('Не удалось понять, где имя клиента, а где дата визита. Укажите колонки ниже.');
  else if (!clients.length) items.push('С этими колонками не нашлось ни одного визита. Проверьте, верно ли они выбраны.');
  else {
    if (state.staleNote) items.push(state.staleNote);
    if (summary.singles === summary.clients && summary.clients > 1) {
      items.push('У каждого клиента в файле только одна дата. Похоже, это список клиентов, а не визитов. Выгрузите журнал записей или укажите обычный срок для вашей услуги.');
    } else if (!summary.baseInterval) {
      items.push('Постоянных клиентов мало, и обычный срок для всей базы посчитать не из чего. Укажите его сами, и новички тоже попадут в расчёт.');
    }
    if (summary.tooSmall) items.push(`В файле ${view.people(summary.clients)}. Список полезен и так, но проценты надёжны примерно от ${MIN_CLIENTS}.`);
  }
  return items;
}

function visibleClients() {
  const { clients } = state.result;
  const q = state.query.trim().toLowerCase();
  const statuses = view.FILTERS.find((f) => f.id === state.filter).statuses;
  // поиск идёт по всей базе, а не только по выбранной группе
  const list = q
    ? clients.filter((c) => [c.name, c.phone, c.service].some((v) => v.toLowerCase().includes(q)))
    : clients.filter((c) => statuses.includes(c.status));
  const order = {
    delay: (a, b) => (b.ratio ?? 0) - (a.ratio ?? 0),
    money: (a, b) => b.total - a.total,
    name: (a, b) => a.name.localeCompare(b.name, 'ru'),
  }[state.sort];
  return list.sort(order);
}

const needsMessage = (c) => [STATUS.due, STATUS.risk, STATUS.lost].includes(c.status);

// Если список уже запомнен, группа сравнения берётся из него, чтобы человек не «переезжал» между группами.
function isHeld(c, snapshot) {
  if (!state.hold || !needsMessage(c)) return false;
  return snapshot ? snapshot.control.includes(c.key) : inControlGroup(c.key, HOLD_PERCENT);
}

function renderClients() {
  const list = visibleClients();
  const snapshot = state.isDemo ? null : readSnapshot();
  const rows = list.slice(0, state.limit).map((c) => view.clientRow(c, {
    open: c.key === state.open, copied: state.copied.has(c.key), held: isHeld(c, snapshot), isDemo: state.isDemo, variant: state.variant,
  })).join('');
  $('clients').innerHTML = rows || `<li class="empty">${state.query ? 'Никого не нашли.' : 'В этой группе никого нет.'}</li>`;
  $('more').hidden = list.length <= state.limit;
  $('copy-list').hidden = !list.length;
}

function renderList() {
  $('tab-list').innerHTML = `${view.summaryBlock(state.result, state.filter)}
    ${view.listTools({ sort: state.sort, query: state.query, hasMoney: state.result.summary.hasMoney })}
    <p class="legend"><i class="dot"></i>визиты <i class="tick"></i>сегодня <span><i class="zone-key due"></i>пора</span><span><i class="zone-key risk"></i>задержка</span><span><i class="zone-key lost"></i>пропал</span></p>
    <ul id="clients"></ul>
    <div class="actions"><button class="button" id="more" type="button">Показать ещё</button>
    <button class="button" id="copy-list" type="button">Скопировать список таблицей</button></div>`;
  renderClients();
}

function renderNumbers() {
  const { result, threshold, share, change } = state;
  $('tab-numbers').innerHTML = view.numbersTab({
    result, threshold, share, change,
    compare: compareThreshold(result.clients, threshold), card: cardText(result.summary.counts), canShare: Boolean(botName),
  });
}

function renderCheck() {
  const { result, visits, isDemo, hold } = state;
  const snapshot = isDemo ? demoSnapshot() : readSnapshot();
  const { counts } = result.summary;
  const check = snapshot && result.today > snapshot.day ? compareGroups(snapshot, visits, result.today) : null;
  const keys = new Set(visits.map((v) => v.key));
  const matched = snapshot ? [...snapshot.test, ...snapshot.control].filter((k) => keys.has(k)).length : 0;
  $('tab-check').innerHTML = view.checkTab({
    snapshot, check, hold, isDemo, matched, holdPercent: HOLD_PERCENT, toWrite: counts.due + counts.risk + counts.lost, canRemind: Boolean(botName),
  });
}

function render() {
  const { summary, clients } = state.result;
  const files = state.sources.length;
  $('base-title').textContent = state.isDemo ? 'Вымышленный салон' : view.people(summary.clients);
  $('base-note').textContent = clients.length ? `${formatDay(summary.from)} – ${formatDay(summary.to)}${files > 1 ? `, файлов: ${files}` : ''}` : '';
  $('again').textContent = state.isDemo ? 'Загрузить свой' : 'Другой файл';

  const items = notes();
  const mustFix = !clients.length || !summary.baseInterval;
  $('notes').innerHTML = items.map((t) => `<p class="note">${view.esc(t)}</p>`).join('') + (state.isDemo ? '' : view.settings({
    source: state.sources[0], files, skipped: state.skipped, today: state.result.today,
    fallbackWeeks: state.fallbackWeeks, baseInterval: summary.baseInterval, open: mustFix || $('settings')?.open,
  }));
  document.querySelector('.tabs').hidden = !clients.length;
  for (const t of ['list', 'numbers', 'check']) {
    $(`tab-${t}`).hidden = !clients.length || t !== state.tab;
    $(`nav-${t}`).setAttribute('aria-selected', t === state.tab);
  }
  if (clients.length) ({ list: renderList, numbers: renderNumbers, check: renderCheck })[state.tab]();
}

// ---------- действия ----------

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('on'), Math.max(2600, text.length * 60));
}

async function copy(text, done) {
  let ok = true;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // во встроенных окнах Clipboard API бывает закрыт
    const area = Object.assign(document.createElement('textarea'), { value: text, className: 'sr' });
    document.body.append(area);
    area.select();
    ok = document.execCommand('copy');
    area.remove();
  }
  haptic();
  toast(ok ? done : 'Не получилось скопировать. Выделите текст вручную.');
  return ok;
}

async function copyMessage(key) {
  const text = $('message').value;
  const blanks = /\[[^\]]+\]/.test(text);
  if (!(await copy(text, blanks ? 'Скопировано. Замените слова в скобках на свои.' : 'Текст скопирован'))) return;
  state.copied.add(key);
}

function copyList() {
  const head = ['Клиент', 'Телефон', 'Услуга', 'Последний визит', 'Дней прошло', 'Обычный срок, дней'];
  const snapshot = state.isDemo ? null : readSnapshot();
  const list = visibleClients().filter((c) => !isHeld(c, snapshot));
  const rows = list.map((c) => [c.name, c.phone, c.service, formatDay(c.last), c.daysSince, c.interval ?? '']);
  copy(toTsv([head, ...rows]), `Скопировано строк: ${list.length}. Вставьте в Excel или заметки.`);
}

function saveList() {
  const snapshot = makeSnapshot(state.result.clients, state.result.today, state.hold ? HOLD_PERCENT : 0);
  if (!writeSnapshot(snapshot)) return toast('Браузер не разрешил сохранить список на устройстве.');
  toast('Список сохранён на этом устройстве');
  renderCheck();
}

function shareCard() {
  const { counts } = state.result.summary;
  if (botName) openBot(encodeCounts(counts));
  else copy(`${cardText(counts)}\n\n${location.origin}${location.pathname}`, 'Карточка скопирована');
}

const CLICK = {
  demo: () => start([makeSource(demoRows(todayDay()))], { isDemo: true }),
  'paste-go': () => start([makeSource(parseDelimited($('paste').value))]),
  again: toStart,
  more: () => { state.limit += PAGE; renderClients(); },
  'copy-list': copyList,
  'share-card': shareCard,
  'save-list': saveList,
  'forget-list': () => { writeSnapshot(null); toast('Сохранённый список удалён'); renderCheck(); },
  remind: () => openBot('remind'),
};

// После перерисовки через innerHTML фокус возвращается на тот же элемент.
function keepFocus(draw) {
  const a = document.activeElement;
  const attr = ['open', 'filter', 'variant', 'role'].find((k) => a?.dataset?.[k] !== undefined);
  const selector = a?.id ? `#${CSS.escape(a.id)}` : attr && `[data-${attr}="${CSS.escape(a.dataset[attr])}"]`;
  draw();
  if (selector && !a.isConnected) document.querySelector(selector)?.focus();
}

function onClick(e) {
  const el = e.target.closest('button');
  if (!el) return;
  const { tab, filter, open, variant, link } = el.dataset;
  if (CLICK[el.id]) CLICK[el.id]();
  else if (tab) { state.tab = tab; haptic(); render(); scrollTo(0, 0); }
  else if (filter) { Object.assign(state, { filter, query: '', open: null, limit: PAGE }); haptic(); renderList(); }
  else if (open !== undefined) { state.open = state.open === open ? null : open; renderClients(); }
  else if (variant) { state.variant = variant; renderClients(); }
  else if (el.dataset.copy !== undefined) copyMessage(el.dataset.copy);
  else if (link) {
    // текст едет с собой в буфере: WhatsApp и звонок не принимают его одинаково
    // ссылка открывается сразу: после await Safari может заблокировать окно
    if ($('message') && !link.startsWith('tel:') && el.closest('.contacts')) copyMessage(state.open);
    openLink(link);
  }
}

document.addEventListener('click', (e) => keepFocus(() => onClick(e)));

document.addEventListener('input', (e) => {
  if (e.target.id === 'query') { Object.assign(state, { query: e.target.value, open: null, limit: PAGE }); renderClients(); }
  if (e.target.id === 'share') {
    const { money } = state.result.summary;
    state.share = +e.target.value;
    $('share-value').textContent = `${state.share}%`;
    $('share-money').textContent = view.about(((money.risk + money.lost) * state.share) / 100);
  }
});

function onChange(e) {
  const { id, value, dataset } = e.target;
  if (id === 'file' && e.target.files.length) {
    loadFiles([...e.target.files]);
    e.target.value = ''; // иначе повторный выбор того же файла не сработает
  } else if (id === 'sort') { state.sort = value; renderClients(); }
  else if (id === 'threshold') { state.threshold = +value; renderNumbers(); }
  else if (id === 'hold') { state.hold = e.target.checked; renderCheck(); }
  else if (id === 'today') { Object.assign(state, { today: value ? parseDate(value) : null, staleNote: '', todayManual: Boolean(value) }); recompute(); }
  else if (id === 'fallback') { state.fallbackWeeks = Math.min(52, Math.max(0, Math.round(+value) || 0)); recompute(); }
  else if (dataset.role) {
    const shape = (s) => (s.header ?? []).join('|');
    const first = shape(state.sources[0]);
    for (const s of state.sources) {
      if (shape(s) !== first) continue;
      for (const role of Object.keys(s.map)) if (s.map[role] === +value) s.map[role] = -1;
      s.map[dataset.role] = +value;
    }
    recompute();
  }
}

document.addEventListener('change', (e) => keepFocus(() => onChange(e)));

for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (e) => {
    if (![...(e.dataTransfer?.types ?? [])].includes('Files')) return; // текст в поля тащить можно
    e.preventDefault();
    if (type === 'drop' && e.dataTransfer.files.length) loadFiles([...e.dataTransfer.files]);
  });
}

$('hero').innerHTML = view.hero(todayDay());
initTelegram({ onBack: toStart }).then(() => showBack(Boolean(state.result)));
if (wantsDemo) CLICK.demo();
