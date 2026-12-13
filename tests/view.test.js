import test from 'node:test';
import assert from 'node:assert/strict';
import * as view from '../app/view.js';
import { STATUS, analyze, parseDate, compareThreshold } from '../src/core.js';

const TODAY = parseDate('2026-12-13');
const EVIL = '"><img src=x onerror=alert(1)>\'';
// Число и «₽» разделяет неразрывный пробел, в тестах сравниваем с обычным.
const plain = (html) => html.replace(/[  ]/g, ' ');
const noInjection = (html) => {
  assert.ok(!html.includes('<img'), html);
  assert.ok(!html.includes(EVIL));
  assert.ok(html.includes('&#60;img src=x onerror=alert(1)&#62;'));
};

const visitsOf = (name, agos, extra = {}) => agos.map((ago) => ({
  client: name, key: name.toLowerCase(), day: TODAY - ago, amount: 1000, service: 'Стрижка', phone: '+7 999 123-45-67', ...extra,
}));
const result = (...lists) => analyze(lists.flat(), { today: TODAY });
const client = (agos, extra, name = 'Анна') => result(visitsOf(name, agos, extra)).clients[0];
const closed = { open: false, copied: false, held: false, isDemo: false, variant: null };
const opened = { ...closed, open: true };

test('esc: экранирует разметку и кавычки, пустые значения превращает в пустую строку', () => {
  assert.equal(view.esc(`<a href="x">'&'</a>`), '&#60;a href=&#34;x&#34;&#62;&#39;&#38;&#39;&#60;/a&#62;');
  assert.equal(view.esc(null), '');
  assert.equal(view.esc(undefined), '');
  assert.equal(view.esc(0), '0');
});

test('числа: рубли, округление до сотен, склонение', () => {
  assert.equal(plain(view.rub(12500.4)), '12 500 ₽');
  assert.equal(plain(view.about(12349)), '≈ 12 300 ₽');
  assert.equal(view.people(1), '1 клиент');
  assert.equal(view.people(22), '22 клиента');
  assert.equal(view.people(111), '111 клиентов');
});

test('clientRow: имя и услуга из файла не становятся разметкой', () => {
  const evil = client([100, 70, 40], { service: EVIL }, EVIL);
  noInjection(view.clientRow(evil, closed));
  noInjection(view.clientRow(evil, opened));
});

test('clientRow: свёрнутая строка без панели, раскрытая с текстом и контактами', () => {
  const c = client([100, 70, 40]);
  const row = view.clientRow(c, closed);
  assert.match(row, /aria-expanded="false"/);
  assert.ok(!row.includes('class="panel"'));
  assert.match(row, /Статус: пора/);
  assert.match(row, /задержка/);

  const panel = view.clientRow(c, opened);
  assert.match(panel, /aria-expanded="true"/);
  assert.match(panel, /3 визита в файле/);
  assert.match(plain(panel), /средний чек 1 000 ₽/);
  assert.match(panel, /data-link="https:\/\/t\.me\/\+79991234567"/);
  assert.match(panel, /data-link="https:\/\/wa\.me\/79991234567"/);
  assert.match(panel, /data-link="tel:\+79991234567"/);
});

test('clientRow: в примере и без телефона кнопок связи нет', () => {
  const demo = view.clientRow(client([100, 70, 40]), { ...opened, isDemo: true });
  assert.ok(!demo.includes('data-link'));
  assert.match(demo, /телефоны вымышлены/);
  const noPhone = view.clientRow(client([100, 70, 40], { phone: '' }), opened);
  assert.ok(!noPhone.includes('data-link'));
  assert.ok(!noPhone.includes('телефоны вымышлены'));
});

test('clientRow: пометки «для сравнения» и «текст скопирован»', () => {
  const c = client([100, 70, 40]);
  assert.match(view.clientRow(c, { ...closed, copied: true }), /текст скопирован/);
  const held = view.clientRow(c, { ...opened, copied: true, held: true });
  assert.match(held, /для сравнения/);
  assert.ok(!held.includes('текст скопирован'));
  assert.match(held, /в группе сравнения/);
});

test('clientRow: нажат выбранный вариант текста, неизвестный заменяется первым', () => {
  const c = client([100, 70, 40]);
  const ids = [...view.clientRow(c, opened).matchAll(/data-variant="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 2);
  const pressed = (variant) => view.clientRow(c, { ...opened, variant }).match(/data-variant="([^"]+)" aria-pressed="true"/)[1];
  assert.equal(pressed(ids[1]), ids[1]);
  assert.equal(pressed('нет такого'), ids[0]);
});

test('clientRow: один визит без срока и будущая запись', () => {
  const single = view.clientRow(client([40], { service: '' }), closed);
  assert.match(single, /нужно больше визитов/);
  assert.match(single, /обычный срок неизвестен/);
  assert.ok(!single.includes('<svg'));
  assert.match(view.clientRow(client([100, 70, 40, -3]), closed), /уже есть запись/);
});

test('strip: «сегодня» не выходит за край, даже если клиента не было очень давно', () => {
  const svg = view.strip(client([2000, 1970, 1940]));
  const at = [...svg.matchAll(/(?:x1|x2|cx)="(-?[\d.]+)%"/g)].map((m) => +m[1]);
  assert.ok(at.length > 3);
  assert.ok(at.every((v) => v >= 0 && v <= 100), at.join(' '));
});

test('hero: три примера с разным итогом', () => {
  const html = view.hero(TODAY);
  for (const word of ['ещё рано', 'пора', 'пропала']) assert.ok(html.includes(word), word);
  assert.equal(html.match(/class="sample"/g).length, 3);
});

test('summaryBlock: итог, нажатый фильтр, пустые группы скрыты', () => {
  const r = result(visitsOf('Анна', [100, 70, 40]), visitsOf('Вера', [90, 60, 10]));
  const html = view.summaryBlock(r, 'write');
  assert.match(html, /1 клиенту пора написать/);
  assert.match(html, /data-filter="write" aria-pressed="true"/);
  assert.match(html, /data-filter="ok" aria-pressed="false"/);
  assert.ok(!html.includes('data-filter="lost"'));
});

test('summaryBlock: писать некому, но фильтр «Написать сегодня» остаётся', () => {
  const html = view.summaryBlock(result(visitsOf('Вера', [90, 60, 10])), 'ok');
  assert.match(html, /Сегодня писать некому/);
  assert.match(html, /data-filter="write"/);
});

test('FILTERS: каждый статус попадает ровно в один фильтр', () => {
  assert.deepEqual(view.FILTERS.flatMap((f) => f.statuses).sort(), Object.values(STATUS).sort());
});

test('listTools: запрос экранирован, порядок по деньгам только при суммах', () => {
  const html = view.listTools({ sort: 'name', query: EVIL, hasMoney: false });
  noInjection(html);
  assert.ok(!html.includes('value="money"'));
  assert.match(html, /value="name" selected/);
  assert.match(view.listTools({ sort: 'money', query: '', hasMoney: true }), /value="money" selected/);
});

const numbers = (r, extra = {}) => view.numbersTab({
  result: r, change: null, threshold: 60, compare: compareThreshold(r.clients, 60), share: 20, card: 'карточка', canShare: false, ...extra,
});

test('numbersTab: мало новичков и нет сумм — без выдуманных цифр', () => {
  const html = numbers(result(visitsOf('Анна', [100, 70, 40], { amount: null })));
  assert.match(html, /Пока мало новичков/);
  assert.ok(!html.includes('Сколько стоит один возврат'));
  assert.ok(!html.includes('За последние 30 дней'));
  assert.match(html, /Скопировать карточку/);
});

test('numbersTab: сценарий возврата считается от чеков задержавшихся', () => {
  const html = plain(numbers(result(visitsOf('Анна', [300, 270, 240], { amount: 5000 })), { share: 50, canShare: true, change: { newlyLost: 2, cameBack: 1 } }));
  assert.match(html, /id="share-money">≈ 2 500 ₽</);
  assert.match(html, /не прогноз/);
  assert.match(html, /<b>2<\/b> перестали приходить/);
  assert.match(html, /Отправить в чат с ботом/);
});

test('numbersTab: карточка экранирована', () => noInjection(numbers(result(visitsOf('Анна', [100, 70, 40])), { card: EVIL })));

const group = (returned, total) => ({ returned, total });
const snapshot = { day: TODAY - 30, test: Array(40).fill('a'), control: Array(40).fill('b') };
const checkTab = (extra) => view.checkTab({ snapshot: null, check: null, hold: false, toWrite: 5, isDemo: false, canRemind: false, holdPercent: 15, ...extra });

test('checkTab: до первого снимка сохранить можно, удалять и сравнивать нечего', () => {
  const html = checkTab();
  assert.match(html, /Запомнить сегодняшний список/);
  assert.ok(!html.includes('forget-list'));
  assert.ok(!html.includes('<table'));
  assert.ok(!html.includes('id="remind"'));
  assert.match(checkTab({ toWrite: 0 }), /id="save-list" type="button" disabled/);
  assert.match(checkTab({ canRemind: true }), /id="remind"/);
});

test('checkTab: вывод не приписывает сообщениям того, чего нет', () => {
  const better = checkTab({ snapshot, check: { days: 30, test: group(20, 40), control: group(10, 40) } });
  assert.match(better, /на 25 п\. п\. больше/);
  assert.ok(!better.includes('может быть случайной'));
  const equal = checkTab({ snapshot, check: { days: 30, test: group(10, 40), control: group(10, 40) } });
  assert.match(equal, /не больше, чем без сообщений/);
  const small = checkTab({ snapshot, check: { days: 30, test: group(20, 40), control: group(1, 5) } });
  assert.match(small, /меньше 30 человек/);
  const empty = checkTab({ snapshot, check: { days: 30, test: group(20, 40), control: group(0, 0) } });
  assert.ok(!empty.includes('вернулось'));
  assert.match(empty, /–/);
});

test('checkTab: в примере нет кнопок сохранения', () => {
  const html = checkTab({ isDemo: true, snapshot, check: { days: 30, test: group(8, 40), control: group(2, 10) } });
  assert.ok(!html.includes('save-list'));
  assert.match(html, /разница между группами случайна/);
});

const source = (rows, map) => ({ rows, header: rows[0], dataStart: 1, map: { client: -1, date: -1, service: -1, amount: -1, phone: -1, status: -1, ...map } });
const settings = (extra) => view.settings({
  source: source([['Клиент', 'Дата', ''], ['Анна', '01.12.2026', 'стрижка']], { client: 0, date: 1 }),
  files: 1, skipped: { cancelled: 0, noDate: 0, noClient: 0 }, today: TODAY, fallbackWeeks: 0, baseInterval: 30, open: false, ...extra,
});

test('settings: выбранные колонки, безымянная колонка, дата расчёта', () => {
  const html = settings();
  assert.equal(html.match(/<select data-role=/g).length, 6);
  assert.match(html, /<option value="0" selected>Клиент \(Анна\)/);
  assert.match(html, /Колонка 3 \(стрижка\)/);
  assert.match(html, /value="2026-12-13"/);
  assert.ok(!html.includes('id="fallback"'));
  assert.ok(!html.includes('Не вошли в расчёт'));
});

test('settings: свой срок спрашиваем, когда его не посчитать; пропуски перечислены', () => {
  const html = settings({ baseInterval: null, files: 2, skipped: { cancelled: 4, noDate: 0, noClient: 2 } });
  assert.match(html, /id="fallback"/);
  assert.match(html, /Не вошли в расчёт: 4 отменённых, 2 без имени\./);
  assert.match(html, /во всех файлах/);
});

test('settings: заголовки и значения колонок экранированы', () => {
  noInjection(settings({ source: source([[EVIL], ['Анна']], { client: 0 }) }));
  const value = settings({ source: source([['Клиент'], ['<b>"x"</b>']], { client: 0 }) });
  assert.ok(!value.includes('<b>'));
});

test('summaryBlock: нулевые части не выводятся, фразы остаются грамотными', () => {
  const text = (counts) => view.summaryBlock({ summary: { clients: 10, counts: { ok: 0, due: 0, risk: 0, lost: 0, ...counts } } }, 'write').replace(/<[^>]+>/g, ' ');
  const onlyDue = text({ ok: 5, due: 2 });
  assert.match(onlyDue, /2 пора прийти\./);
  assert.ok(!/ 0 |Ещё/.test(onlyDue), onlyDue);
  const onlyRisk = text({ ok: 5, risk: 1, lost: 3 });
  assert.match(onlyRisk, /1 уже задерживается\. Ещё 3 не приходят/);
  assert.ok(!onlyRisk.includes('пора прийти'));
  const none = text({ ok: 10 });
  assert.match(none, /Никто не выбился из графика\./);
  assert.ok(!none.includes('кроме'));
  assert.match(text({ ok: 5, lost: 5 }), /кроме тех, кто уже пропал: 5\./);
});

test('numbersTab: достаточно новичков — доля вернувшихся и ориентир, а не заглушка', () => {
  const r = result(Array.from({ length: 12 }, (_, i) => visitsOf(`Клиент ${i}`, i < 6 ? [200, 100] : [200])).flat());
  const html = numbers(r);
  assert.match(html, /из 12 клиентов вернулись/);
  assert.match(html, /Boulevard/);
  assert.ok(!html.includes('Пока мало новичков'));
});

test('numbersTab: если срок не меняет картину, так и сказано', () => {
  const r = result(visitsOf('Анна', [100, 70, 40]), visitsOf('Вера', [90, 60, 10]));
  const html = numbers(r, { compare: { unseen: 0, falseAlarm: 0 } });
  assert.match(html, /даёт тот же результат/);
  assert.ok(!html.includes('class="pair"'));
});

test('checkTab: клиентов из списка нет в файле — предупреждение вместо вывода', () => {
  const check = { days: 30, test: group(0, 40), control: group(0, 40) };
  const html = checkTab({ snapshot, check, matched: 0 });
  assert.match(html, /не нашлись/);
  assert.match(html, /колонки имени и телефона/);
  assert.ok(!html.includes('<table'));
  assert.ok(!html.includes('вернулось'));
  const found = checkTab({ snapshot, check: { days: 30, test: group(20, 40), control: group(10, 40) }, matched: 5 });
  assert.ok(!found.includes('не нашлись'));
  assert.match(found, /<table/);
});

test('checkTab: доля группы сравнения берётся из параметра', () => {
  assert.match(checkTab({ holdPercent: 20 }), /Не писать 20% списка/);
  assert.ok(!checkTab({ holdPercent: 20 }).includes('15%'));
});

test('checkTab: есть снимок, но сверки нет — просьба загрузить свежую выгрузку', () => {
  const html = checkTab({ snapshot, check: null });
  assert.match(html, /Загрузите сюда свежую выгрузку/);
  assert.match(html, /Запомнить новый список/);
  assert.match(html, /id="forget-list"/);
  assert.ok(!html.includes('<table'));
});

test('settings: заданный срок остаётся в поле, даже если базовый посчитан', () => {
  const html = settings({ baseInterval: 30, fallbackWeeks: 6 });
  assert.match(html, /id="fallback"[^>]*value="6"/);
});

test('clientRow: номер, из которого нельзя собрать ссылку, не даёт кнопок связи', () => {
  const html = view.clientRow(client([100, 70, 40], { phone: '123' }), opened);
  assert.ok(!html.includes('data-link'));
  assert.ok(!html.includes('class="contacts"'));
});

test('clientRow: ключ клиента с кавычкой экранирован в data-open и data-copy', () => {
  const c = { ...client([100, 70, 40]), key: EVIL };
  const html = view.clientRow(c, opened);
  const escaped = view.esc(EVIL);
  assert.ok(html.includes(`data-open="${escaped}"`));
  assert.ok(html.includes(`data-copy="${escaped}"`));
  assert.ok(!html.includes(`data-open="${EVIL}"`));
  assert.ok(!html.includes('<img'));
});
