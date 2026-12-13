// Разметка экранов: функции «данные → HTML». Всё, что пришло из файла, проходит через esc().
import { STATUS, humanDays, everyPhrase, formatDay, plural, messages, phoneForLink } from '../src/core.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const number = (n) => Math.round(n).toLocaleString('ru-RU');
export const rub = (n) => `${number(n)} ₽`;
// Сценарий не точнее исходных допущений, поэтому округляем до сотен.
export const about = (n) => `≈ ${rub(Math.round(n / 100) * 100)}`;
export const people = (n) => `${number(n)} ${plural(n, ['клиент', 'клиента', 'клиентов'])}`;
const percent = (x) => `${Math.round(x * 100)}%`;

export const FILTERS = [
  { id: 'write', label: 'Написать сегодня', statuses: [STATUS.due, STATUS.risk] },
  { id: 'lost', label: 'Пропали', statuses: [STATUS.lost] },
  { id: 'ok', label: 'В графике', statuses: [STATUS.ok] },
  { id: 'booked', label: 'Записаны', statuses: [STATUS.booked] },
  { id: 'unknown', label: 'Мало данных', statuses: [STATUS.unknown] },
];
const BAR_ORDER = [STATUS.ok, STATUS.booked, STATUS.due, STATUS.risk, STATUS.lost, STATUS.unknown];
const STATUS_LABEL = { ok: 'в графике', booked: 'записан', due: 'пора', risk: 'задерживается', lost: 'пропал', unknown: 'мало данных' };

// Ось полосы — личный промежуток клиента: последний визит всегда в одной точке,
// поэтому пороги 1×, 1,5× и 2× стоят друг под другом у всех строк.
const LEFT = 3.2;
const RIGHT = 3.2;
const x = (units) => `${(((units + LEFT) / (LEFT + RIGHT)) * 100).toFixed(2)}%`;
const width = (units) => `${((units / (LEFT + RIGHT)) * 100).toFixed(2)}%`;

export function strip(c) {
  if (!c.interval) return '';
  const past = c.days.map((d) => (d - c.last) / c.interval).filter((u) => u >= -LEFT + 0.08);
  const now = Math.min(c.ratio, RIGHT - 0.1);
  const dots = past.map((u) => `<circle class="${u === 0 ? 'last' : 'visit'}" cx="${x(u)}" cy="50%" r="${u === 0 ? 4.5 : 3.5}"/>`).join('');
  return `<svg class="strip s-${c.status}" aria-hidden="true">
    <rect class="zone due" x="${x(1)}" width="${width(0.5)}" y="0" height="100%"/>
    <rect class="zone risk" x="${x(1.5)}" width="${width(0.5)}" y="0" height="100%"/>
    <rect class="zone lost" x="${x(2)}" width="${width(RIGHT - 2)}" y="0" height="100%"/>
    <line class="past" x1="${past.length > 1 ? x(past[0]) : x(0)}" x2="${x(0)}" y1="50%" y2="50%"/>
    <line class="gap" pathLength="1" x1="${x(0)}" x2="${x(now)}" y1="50%" y2="50%"/>
    <line class="today" x1="${x(now)}" x2="${x(now)}" y1="22%" y2="78%"/>${dots}
  </svg>`;
}

function delay(c) {
  if (c.status === STATUS.booked) return 'уже есть запись';
  if (!c.interval) return 'нужно больше визитов';
  const late = c.daysSince - c.interval;
  if (late < 0) return 'в своём графике';
  return late === 0 ? 'срок сегодня' : `задержка ${humanDays(late)}`;
}

const SOURCE = { own: '', service: 'обычно ', base: 'по базе ' };
const rhythm = (c) => (c.interval ? SOURCE[c.intervalSource] + everyPhrase(c.interval) : '');

export function hero(today) {
  const weeks = (n) => n * 7;
  const sample = (name, service, interval, status) => ({
    name, service, interval, status, intervalSource: 'own', last: today - weeks(6), daysSince: weeks(6), ratio: weeks(6) / interval,
    days: [3, 2, 1, 0].map((n) => today - weeks(6) - n * interval),
  });
  return [
    sample('Ольга', 'окрашивание', weeks(9), STATUS.ok),
    sample('Елена', 'стрижка', weeks(5), STATUS.due),
    sample('Марина', 'маникюр', weeks(3), STATUS.lost),
  ].map((c) => `<div class="sample"><p><b>${c.name}</b></p><p class="meta">${c.service}, ${everyPhrase(c.interval)}</p>${strip(c)}
    <p class="verdict s-${c.status}">${{ ok: 'ещё рано', due: 'пора', lost: 'пропала' }[c.status]}</p></div>`).join('')
    + '<p class="legend"><i class="dot"></i>визиты <i class="tick"></i>сегодня</p>';
}

// ---------- вкладка «Кому писать» ----------

export function summaryBlock({ summary }, filter) {
  const { counts } = summary;
  const total = summary.clients;
  let at = 0;
  const segments = BAR_ORDER.filter((s) => counts[s]).map((s) => {
    const w = (counts[s] / total) * 100;
    const rect = `<rect class="fill s-${s}" x="${at.toFixed(2)}%" width="${w.toFixed(2)}%" height="100%"/>`;
    at += w;
    return rect;
  }).join('');
  const toWrite = counts.due + counts.risk;
  const waiting = [counts.due && `${number(counts.due)} пора прийти`, counts.risk && `${number(counts.risk)} уже ${plural(counts.risk, ['задерживается', 'задерживаются', 'задерживаются'])}`].filter(Boolean).join(', ');
  const lead = toWrite
    ? `<h2>${number(toWrite)} ${plural(toWrite, ['клиенту', 'клиентам', 'клиентам'])} пора написать</h2>
       <p>${waiting}.${counts.lost ? ` Ещё ${number(counts.lost)} не ${plural(counts.lost, ['приходит', 'приходят', 'приходят'])} вдвое дольше обычного.` : ''}</p>`
    : `<h2>Сегодня писать некому</h2><p>Никто не выбился из графика${counts.lost ? `, кроме тех, кто уже пропал: ${number(counts.lost)}` : ''}.</p>`;
  const chips = FILTERS.map((f) => ({ ...f, n: f.statuses.reduce((s, k) => s + counts[k], 0) }))
    .filter((f) => f.n || f.id === 'write')
    .map((f) => `<button class="chip" type="button" data-filter="${f.id}" aria-pressed="${f.id === filter}">${f.statuses.map((s) => `<i class="dot s-${s}"></i>`).join('')}${f.label} <b>${number(f.n)}</b></button>`).join('');
  return `<div class="lead-block">${lead}<svg class="total" aria-hidden="true">${segments}</svg></div><div class="chips">${chips}</div>`;
}

export function listTools({ sort, query, hasMoney }) {
  const options = [['delay', 'дольше ждём'], ...(hasMoney ? [['money', 'больше купили']] : []), ['name', 'по имени']];
  return `<div class="tools">
    <input id="query" type="search" placeholder="Найти клиента" aria-label="Поиск по имени, телефону или услуге" value="${esc(query)}">
    <select id="sort" aria-label="Порядок">${options.map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('')}</select>
  </div>`;
}

export function clientRow(c, { open, copied, held, isDemo, variant }) {
  return `<li class="client${open ? ' open' : ''}">
    <button class="row" type="button" data-open="${esc(c.key)}" aria-expanded="${open}">
      <span class="name"><i class="dot s-${c.status}"></i>${esc(c.name)}${held ? '<em>для сравнения</em>' : copied ? '<em>текст скопирован</em>' : ''}</span>
      <span class="delay">${delay(c)}</span>
      <span class="meta">${[c.service, rhythm(c)].filter(Boolean).map(esc).join(', ') || 'обычный срок неизвестен'}</span>
      ${strip(c)}
      <span class="sr">Статус: ${STATUS_LABEL[c.status]}</span>
    </button>${open ? clientPanel(c, { isDemo, held, variant }) : ''}</li>`;
}

function clientPanel(c, { isDemo, held, variant }) {
  const all = messages(c);
  const current = all.find((m) => m.id === variant) ?? all[0];
  const facts = [
    `Последний визит ${formatDay(c.last)}, прошло ${humanDays(c.daysSince)}`,
    `${c.visits} ${plural(c.visits, ['визит', 'визита', 'визитов'])} в файле`,
    c.avgCheck ? `средний чек ${rub(c.avgCheck)}` : '',
  ].filter(Boolean).join(' · ');
  const phone = phoneForLink(c.phone);
  const links = isDemo
    ? '<p class="hint">В примере телефоны вымышлены. С вашим файлом здесь будут кнопки Telegram, WhatsApp и звонка.</p>'
    : phone
      ? `<div class="contacts"><button type="button" data-link="https://t.me/${phone}">Telegram</button><button type="button" data-link="https://wa.me/${phone.slice(1)}">WhatsApp</button><button type="button" data-link="tel:${phone}">Позвонить</button></div>`
      : '';
  return `<div class="panel">
    <p class="facts">${facts}</p>
    ${held ? '<p class="hint">Этот клиент в группе сравнения. Если написать и ему, вы не узнаете, помогают ли сообщения.</p>' : ''}
    <div class="variants">${all.map((m) => `<button type="button" data-variant="${m.id}" aria-pressed="${m === current}">${m.title}</button>`).join('')}</div>
    <textarea id="message" rows="5" aria-label="Текст сообщения">${esc(current.text)}</textarea>
    <button class="button primary" type="button" data-copy="${esc(c.key)}">Скопировать текст</button>
    ${links}
  </div>`;
}

// ---------- вкладка «Цифры» ----------

export function numbersTab({ result, change, threshold, compare, share, card, canShare }) {
  const { summary } = result;
  const { secondVisit: second, counts, money } = summary;
  const late = counts.risk + counts.lost;
  const lateMoney = money.risk + money.lost;
  return `
  <article>
    <h2>Приходят ли новички второй раз</h2>
    ${second.eligible >= 10
    ? `<p class="big">${percent(second.rate)}</p><p>${number(second.returned)} из ${people(second.eligible)} вернулись в течение ${second.windowDays} дней после первого визита в файле. Тех, у кого этот срок ещё не вышел, не считаем.</p>
       <p class="hint">Для ориентира: в салонах США второй раз приходят 45%, в лучшей десятой части салонов 70%. Это данные сервиса Boulevard, он считает немного иначе. Точнее сравнивать себя с собой через месяц.</p>`
    : '<p>Пока мало новичков, у которых прошло хотя бы 90 дней после первого визита. Нужна история подлиннее.</p>'}
  </article>
  ${change ? `<article>
    <h2>За последние 30 дней</h2>
    <div class="pair"><p><b>${number(change.newlyLost)}</b> перестали приходить</p><p><b>${number(change.cameBack)}</b> вернулись после задержки</p></div>
  </article>` : ''}
  ${summary.withOwnInterval ? `<article>
    <h2>Если мерить всех одним сроком</h2>
    <p>Обычно пропавшим считают любого, кто не был
      <select id="threshold" aria-label="Срок в днях">${[30, 45, 60, 90].map((d) => `<option${d === threshold ? ' selected' : ''}>${d}</option>`).join('')}</select> дней. Такое правило в этой базе:</p>
    ${compare.unseen || compare.falseAlarm
    ? `<div class="pair"><p><b>${number(compare.unseen)}</b> ещё не видит: они ходят часто и уже сильно задержались</p><p><b>${number(compare.falseAlarm)}</b> тревожит зря: они ходят редко и ещё в графике</p></div>`
    : '<p>даёт тот же результат, что и личный ритм. Попробуйте другой срок.</p>'}
  </article>` : ''}
  ${summary.hasMoney && late ? `<article>
    <h2>Сколько стоит один возврат</h2>
    <p>Задерживаются и пропали ${people(late)}. Если вернётся <output id="share-value">${share}%</output> и каждый придёт один раз со своим средним чеком:</p>
    <input id="share" type="range" min="5" max="50" step="5" value="${share}" aria-label="Доля вернувшихся">
    <p class="big" id="share-money">${about((lateMoney * share) / 100)}</p>
    <p class="hint">Это арифметика на ваших чеках, а не прогноз. Какая доля вернётся на самом деле, покажет вкладка «Проверка».</p>
  </article>` : ''}
  <article>
    <h2>Карточка для знакомого</h2>
    <p>В ней только количество по группам, без имён, телефонов и сумм.</p>
    <pre class="card">${esc(card)}</pre>
    <button class="button primary" id="share-card" type="button">${canShare ? 'Отправить в чат с ботом' : 'Скопировать карточку'}</button>
  </article>`;
}

// ---------- вкладка «Проверка» ----------

function verdict({ test, control }) {
  if (!test.total || !control.total) return '';
  const diff = Math.round((test.returned / test.total - control.returned / control.total) * 100);
  const small = Math.min(test.total, control.total) < 30;
  const text = diff > 0 ? `Среди тех, кому вы собирались написать, вернулось на ${diff} п. п. больше.` : 'Среди тех, кому вы собирались написать, вернулось не больше, чем без сообщений.';
  return `<p>${text}${small ? ' Но в одной из групп меньше 30 человек, поэтому разница может быть случайной.' : ''}</p>`;
}

const NO_MATCH = '<p class="hint">Клиенты из сохранённого списка в этом файле не нашлись. Проверьте, что колонки имени и телефона выбраны так же, как при сохранении.</p>';

function comparison(check) {
  const line = (label, g) => `<tr><th>${label}</th><td>${number(g.returned)} из ${number(g.total)}</td><td><b>${g.total ? percent(g.returned / g.total) : '–'}</b></td></tr>`;
  return `<table><caption>Кто пришёл за ${humanDays(check.days)} после снимка</caption>${line('В списке на сообщение', check.test)}${line('Оставлены для сравнения', check.control)}</table>`;
}

export function checkTab({ snapshot, check, hold, toWrite, isDemo, canRemind, matched, holdPercent }) {
  const saved = snapshot && `<p>Список от ${formatDay(snapshot.day)} сохранён на этом устройстве: ${people(snapshot.test.length)} к сообщениям, ${number(snapshot.control.length)} для сравнения.</p>`;
  return `
  <article>
    <h2>Работают ли ваши сообщения</h2>
    <p>Часть клиентов вернётся и без напоминаний. Чтобы увидеть вклад сообщений, оставьте небольшую группу без них и через месяц сравните.</p>
    <label class="switch"><input id="hold" type="checkbox"${hold ? ' checked' : ''}><span>Не писать ${holdPercent}% списка, оставить для сравнения</span></label>
    ${isDemo
    ? `<p class="hint">Так выглядит сверка через месяц. В примере никому не писали, поэтому разница между группами случайна: на маленькой базе это обычное дело.</p>${check ? comparison(check) : ''}`
    : `${saved ?? ''}${check ? (matched === 0 ? NO_MATCH : comparison(check) + verdict(check)) : snapshot ? '<p class="hint">Загрузите сюда свежую выгрузку через месяц, и появится сравнение.</p>' : ''}
      <div class="actions">
        <button class="button${snapshot ? '' : ' primary'}" id="save-list" type="button"${toWrite ? '' : ' disabled'}>${snapshot ? 'Запомнить новый список' : 'Запомнить сегодняшний список'}</button>
        ${snapshot ? '<button class="button" id="forget-list" type="button">Удалить сохранённый</button>' : ''}
        ${canRemind ? '<button class="button" id="remind" type="button">Напомнить в Telegram через 30 дней</button>' : ''}
      </div>`}
  </article>
  <article>
    <h2>Как это считается</h2>
    <ul>
      <li>Обычный срок клиента: среднее трёх последних промежутков между визитами на его основную услугу.</li>
      <li>Если визитов меньше трёх, берём типичный срок этой услуги (пометка «обычно»), а если его не из чего посчитать, типичный срок всей базы (пометка «по базе»).</li>
      <li>Прошёл один срок: пора. Полтора: задерживается. Два: пропал.</li>
      <li>Отменённые визиты не считаются. Клиенты с будущей записью вынесены отдельно.</li>
    </ul>
  </article>
  <article>
    <h2>Чему не верить</h2>
    <ul>
      <li>«Пропал» означает только долгую паузу. Человек мог переехать или сменить номер.</li>
      <li>Тексты сообщений — варианты для пробы. Два независимых исследования не нашли эффекта от разовых напоминаний, поэтому проверяйте на своей базе.</li>
      <li>Расчёт подходит для услуг, за которыми возвращаются. Для ремонта или свадеб он бесполезен.</li>
      <li>Перед рассылкой убедитесь, что клиент согласен получать сообщения.</li>
    </ul>
  </article>
  <article>
    <h2>Что делать дальше</h2>
    <p>В каталоге Семёна Панова есть инструменты для возвращения клиентов и первого визита.</p>
    <button class="button" type="button" data-link="https://instrumenty.svpanov.ru/?utm_source=kto_propal">Открыть каталог</button>
  </article>`;
}

// ---------- настройки расчёта ----------

const ROLES = [['client', 'Клиент'], ['date', 'Дата визита'], ['service', 'Услуга'], ['amount', 'Сумма'], ['phone', 'Телефон'], ['status', 'Статус']];

export function settings({ source, files, skipped, today, fallbackWeeks, baseInterval, open }) {
  const width = Math.max(...source.rows.slice(0, 60).map((r) => r.length));
  const sampleRow = source.rows[source.dataStart] ?? [];
  const name = (i) => source.header?.[i] || `Колонка ${i + 1}`;
  const option = (i, selected) => `<option value="${i}"${i === selected ? ' selected' : ''}>${esc(name(i))}${sampleRow[i] ? ` (${esc(sampleRow[i].slice(0, 24))})` : ''}</option>`;
  const missed = [
    skipped.cancelled && `${number(skipped.cancelled)} отменённых`,
    skipped.noDate && `${number(skipped.noDate)} без даты`,
    skipped.noClient && `${number(skipped.noClient)} без имени`,
  ].filter(Boolean).join(', ');
  return `<details class="plain" id="settings"${open ? ' open' : ''}>
    <summary>Колонки и дата расчёта</summary>
    <div class="fields">
      ${ROLES.map(([role, label]) => `<label>${label}<select data-role="${role}"><option value="-1">нет в файле</option>${Array.from({ length: width }, (_, i) => option(i, source.map[role])).join('')}</select></label>`).join('')}
      <label>Считать на дату<input id="today" type="date" value="${new Date(today * 86400000).toISOString().slice(0, 10)}"></label>
      ${baseInterval && !fallbackWeeks ? '' : `<label>Обычный срок для вашей услуги, недель<input id="fallback" type="number" inputmode="numeric" min="1" max="52" value="${fallbackWeeks || ''}" placeholder="например, 4"></label>`}
    </div>
    ${files > 1 ? '<p class="hint">Колонки меняются сразу во всех файлах с такой же шапкой.</p>' : ''}
    ${missed ? `<p class="hint">Не вошли в расчёт: ${missed}.</p>` : ''}
  </details>`;
}
