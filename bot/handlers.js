import { analyze, buildVisits, detectColumns, everyPhrase, formatDay, humanDays, parseAmount, plural, quickScenario, todayDay } from '../src/core.js';
import { demoRows } from '../src/demo.js';
import { cardText, decodeCounts } from '../src/share.js';

const AUTHOR_URL = 'https://t.me/svpanov_bot?start=kto_propal';
const REMIND_DAYS = 30;
const RETRY_MS = 10 * 60 * 1000;
const STEPS = [5, 10, 20];
const QUICK_MAX = 5000;

export const COMMANDS = [
  { command: 'start', description: 'Начать' },
  { command: 'example', description: 'Посмотреть на примере' },
  { command: 'quick', description: 'Быстрый расчёт, 4 цифры' },
  { command: 'how', description: 'Как это считается' },
  { command: 'remind', description: 'Напомнить через 30 дней' },
  { command: 'cancel', description: 'Отменить расчёт' },
];

const QUESTIONS = [
  { key: 'newPerMonth', text: 'Сколько новых клиентов приходит к вам в месяц?', example: '40', max: 10000, int: true },
  { key: 'returnedPerMonth', text: 'Сколько из них приходят второй раз?', example: '12', max: 10000, int: true, zero: true },
  { key: 'avgCheck', text: 'Какой у вас средний чек, в рублях?', example: '2 500', max: 1000000, int: true },
  { key: 'visitsPerYear', text: 'Сколько раз в год приходит постоянный клиент?', example: '6', max: 100 },
];

export const isHttps = (url) => {
  try { return new URL(url).protocol === 'https:'; } catch { return false; }
};

// Ссылка на мини-приложение: бот передаёт своё имя, чтобы приложение могло вернуть в чат.
export function appLink(webAppUrl, botUsername, demo = false) {
  const u = new URL(webAppUrl);
  if (botUsername) u.searchParams.set('bot', botUsername);
  if (demo) u.searchParams.set('demo', '1');
  return u.href;
}

const fmt = (n) => n.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const pct = (rate) => fmt(Math.round(rate * 1000) / 10);
const money = (n) => `${fmt(Math.round(n / (n >= 1000 ? 100 : 10)) * (n >= 1000 ? 100 : 10))} ₽`;
const clientsWord = (n) => (Number.isInteger(n) ? plural(n, ['клиент', 'клиента', 'клиентов']) : 'клиента');

// «2,5 тыс», «3 т.р.», «3к»: число в тысячах.
const THOUSANDS = /^\s*(?:тыс[а-яё]*|т\.\s*р|к|k)(?![a-zа-яё])/i;

// Пробел разделяет тысячи, только если после него ровно три цифры: «40 12» — это 40, а не 4012.
function parseNumber(text, thousands = false) {
  const m = text.match(/\d{1,3}(?:[ \u00a0\u202f\u2009]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*/);
  let v = m ? parseAmount(m[0]) : null;
  if (v !== null && thousands && THOUSANDS.test(text.slice(m.index + m[0].length))) v *= 1000;
  return v !== null && /(^|\s)[-−–]\s*\d/.test(text) ? -v : v;
}

const ask = (step) => `${step + 1} из ${QUESTIONS.length}. ${QUESTIONS[step].text} Например: ${QUESTIONS[step].example}`;

function checkAnswer(q, v, answers) {
  if (v === null || !Number.isFinite(v)) return `Не вижу числа. Напишите цифрами, например: ${q.example}.`;
  if (q.zero ? v < 0 : v <= 0) return q.zero ? 'Нужно число не меньше нуля.' : 'Нужно число больше нуля.';
  if (q.key === 'returnedPerMonth' && v > answers.newPerMonth) return `Вернувшихся не может быть больше, чем новых: у вас их ${answers.newPerMonth}.`;
  if (v > q.max) return `Многовато, похоже на опечатку. Верхняя граница: ${fmt(q.max)}.`;
  return null;
}

const HOW_TEXT = [
  'Как это считается',
  '',
  'У каждого клиента свой обычный промежуток между визитами: среднее трёх последних. Если прошло больше этого промежутка, клиенту пора прийти. От полутора промежутков он задерживается, от двух пропал. Если визитов меньше трёх, берём типичный промежуток этой услуги, а если его не посчитать, всей базы.',
  '',
  'Чем отличается от программ записи: в YCLIENTS срок потери один на весь филиал, а здесь у каждого клиента свой.',
  '',
  'Чего мы не обещаем: что клиент вернётся после сообщения. Деньги считаем только как сценарий на ваших цифрах, не как прогноз.',
].join('\n');

export function createHandlers({ api, webAppUrl, botUsername, reminders, now = () => new Date(), log = console.error, signal }) {
  const webOk = isHttps(webAppUrl);
  const quick = new Map(); // chatId -> { step, answers }
  // Ответы людям не ждут долгого 429: иначе один, кто шлёт сообщения пачкой, задержит ответы всем.
  const call = (method, params) => api.call(method, params, { maxWaitMs: 2000 });

  const web = (text, demo) => (webOk ? { text, web_app: { url: appLink(webAppUrl, botUsername, demo) } } : null);
  const cb = (text, data) => ({ text, callback_data: data });
  const url = (text, href) => ({ text, url: href });
  const keyboard = (...rows) => ({ inline_keyboard: rows.map((r) => r.filter(Boolean)).filter((r) => r.length) });
  const author = () => url('Инструменты Семёна Панова', AUTHOR_URL);

  const send = (chatId, text, reply_markup) =>
    call('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...(reply_markup && { reply_markup }) });

  const menu = () => keyboard(
    [web('Проверить свою базу')],
    [cb('Посмотреть на примере', 'example')],
    [cb('Быстрый расчёт, 4 цифры', 'quick')],
    [cb('Как это считается', 'how')],
  );

  const welcome = (chatId) => send(chatId, [
    'Я помогаю увидеть, кто из клиентов перестал приходить и кому стоит написать.',
    'Выгрузку визитов проверяет мини-приложение прямо на вашем телефоне: файл остаётся у вас и никуда не отправляется.',
    'Можно сначала посмотреть на примере или прикинуть выгоду по четырём цифрам.',
  ].join('\n'), menu());

  async function example(chatId) {
    const today = todayDay(now());
    const rows = demoRows(today);
    const { map, dataStart } = detectColumns(rows);
    const { summary, clients } = analyze(buildVisits(rows, map, dataStart).visits, { today });
    const risky = clients.filter((c) => c.status === 'risk').sort((a, b) => b.total - a.total).slice(0, 3);
    const lines = risky.map((c) => `• ${c.name}, ${c.service.toLowerCase()}: обычно ${everyPhrase(c.interval)}, прошло ${humanDays(c.daysSince)}`);
    const text = [
      'Пример на вымышленном салоне.',
      '',
      cardText(summary.counts),
      ...(lines.length ? ['', 'Среди тех, кто задерживается:', ...lines] : []),
      '',
      'В приложении у каждого клиента есть готовый текст сообщения.',
    ].join('\n');
    await send(chatId, text, keyboard([web('Открыть пример целиком', true)], [web('Проверить свою базу')], [author()]));
  }

  function quickView(a, pp) {
    const rate = a.returnedPerMonth / a.newPerMonth;
    const room = Math.max(0, (1 - rate) * 100);
    const head = `Сейчас второй раз приходят ${a.returnedPerMonth} из ${a.newPerMonth} ${plural(a.newPerMonth, ['нового клиента', 'новых клиентов', 'новых клиентов'])} в месяц: ${pct(rate)}%.`;
    const tail = 'Это арифметика на ваших цифрах, а не прогноз: получится ли вернуть клиентов, зависит от вас и от них.';
    const rowsTail = [[web('Найти, кто именно пропал')], [cb('Посчитать заново', 'quick')], [author()]];
    if (room < 1e-9) {
      return { text: [head, '', 'Возвращаются уже все, прибавлять некуда.', '', tail].join('\n'), markup: keyboard(...rowsTail) };
    }
    const capped = pp > room + 1e-9;
    const target = Math.min(1, rate + pp / 100);
    const s = quickScenario({ ...a, targetRate: target });
    const extra = Math.round(s.extraClients * 10) / 10;
    const goal = capped
      ? `Выше 100% не бывает, поэтому считаю до 100%: это ещё ${fmt(Math.round(room * 10) / 10)} п.п.`
      : `Если вернётся на ${pp} процентных пунктов больше (до ${pct(target)}%)`;
    const result = `${capped ? 'Получается' : 'получится'} ещё ${fmt(extra)} ${clientsWord(extra)} в месяц. Те, кто пришёл за один такой месяц, за год принесут около ${money(s.extraPerCohort)} при чеке ${money(a.avgCheck)} и ${fmt(a.visitsPerYear)} ${plural(a.visitsPerYear, ['визите', 'визитах', 'визитах'])} в год.`;
    const data = (p) => `q:${p}:${a.newPerMonth}:${a.returnedPerMonth}:${a.avgCheck}:${a.visitsPerYear}`;
    return {
      text: [head, '', capped ? `${goal} ${result}` : `${goal}, ${result}`, '', tail].join('\n'),
      markup: keyboard(STEPS.map((p) => cb(`${p === pp ? '• ' : ''}+${p} п.п.`, data(p))), ...rowsTail),
    };
  }

  function startQuick(chatId) {
    quick.delete(chatId);
    if (quick.size >= QUICK_MAX) quick.delete(quick.keys().next().value); // брошенные расчёты не копятся
    quick.set(chatId, { step: 0, answers: {} });
    return send(chatId, `Быстрый расчёт: четыре вопроса, отвечайте цифрами. Остановить можно командой /cancel.\n\n${ask(0)}`);
  }

  async function quickAnswer(chatId, text) {
    const st = quick.get(chatId);
    const q = QUESTIONS[st.step];
    let v = parseNumber(text, q.key === 'avgCheck');
    if (v !== null) v = q.int ? Math.round(v) : Math.round(v * 10) / 10;
    const err = checkAnswer(q, v, st.answers);
    if (err) return send(chatId, `${err}\n\n${ask(st.step)}`);
    st.answers[q.key] = v;
    if (++st.step < QUESTIONS.length) return send(chatId, ask(st.step));
    quick.delete(chatId);
    const { text: out, markup } = quickView(st.answers, 10);
    return send(chatId, out, markup);
  }

  // Пересчёт по кнопке: все числа берём из callback_data, состояние в памяти не нужно.
  async function recalc(cq) {
    const [, pp, ...nums] = cq.data.split(':').map(Number);
    const a = Object.fromEntries(QUESTIONS.map((q, i) => [q.key, nums[i]]));
    const valid = STEPS.includes(pp) && nums.length === QUESTIONS.length && QUESTIONS.every((q) => !checkAnswer(q, a[q.key], a));
    if (!valid) return 'Кнопка устарела, посчитайте заново';
    const { text, markup } = quickView(a, pp);
    try {
      await call('editMessageText', { chat_id: cq.message.chat.id, message_id: cq.message.message_id, text, reply_markup: markup });
    } catch (err) {
      if (!/not modified/i.test(err.message)) throw err;
    }
    return undefined;
  }

  async function card(chatId, counts) {
    const text = `${cardText(counts)}\n\nПосчитано ботом «Кто пропал»: имён и телефонов здесь нет.`;
    const share = new URL('https://t.me/share/url');
    share.searchParams.set('url', `https://t.me/${botUsername}?start=fwd`);
    share.searchParams.set('text', text);
    await send(chatId, text, keyboard(
      [url('Проверить свою базу', `https://t.me/${botUsername}?start=fwd`)],
      [url('Переслать знакомому', share.href.replace(/\+/g, '%20'))],
    ));
  }

  async function remind(chatId) {
    const at = now().getTime() + REMIND_DAYS * 864e5;
    try {
      reminders.add(chatId, at);
    } catch (err) {
      log(`Не записалось напоминание: ${err.message}`);
      return send(chatId, 'Не получилось поставить напоминание. Попробуйте позже.');
    }
    return send(chatId, `Напомню ${formatDay(todayDay(new Date(at)))}, через ${REMIND_DAYS} дней. Тогда выгрузите визиты заново и откройте проверку: увидите, кто вернулся.`);
  }

  let reminding = false;
  async function runReminders() {
    if (reminding) return;
    reminding = true;
    try {
      const t = now().getTime();
      for (const { chatId } of reminders.due(t)) {
        if (signal?.aborted) break;
        try {
          await send(chatId, `Прошло ${REMIND_DAYS} дней. Выгрузите визиты заново и откройте проверку: увидите, кто вернулся.`, keyboard([web('Открыть проверку')]));
        } catch (err) {
          log(`Напоминание для чата ${chatId}: ${err.message}`);
          try {
            if (err.code === 403 || err.code === 400) reminders.remove(chatId);
            else reminders.add(chatId, t + RETRY_MS);
          } catch (e) { log(`Напоминание для чата ${chatId}, запись: ${e.message}`); }
          continue;
        }
        // Уже отправлено: сбой записи не должен приводить к повторной отправке
        try { reminders.remove(chatId); } catch (e) { log(`Напоминание для чата ${chatId}, запись: ${e.message}`); }
      }
    } finally {
      reminding = false;
    }
  }

  const fileReply = (chatId, messageId) => send(chatId,
    'В таком файле, фото или контакте могут быть данные ваших клиентов, поэтому присылать их в чат не нужно. Я ничего не скачиваю и не открываю. Выберите файл в окне проверки: он обработается на телефоне и никуда не уйдёт.',
    keyboard([web('Открыть проверку')], [cb('Удалить файл из чата', `del:${messageId}`)]));

  async function deleteFile(cq) {
    const id = Number(cq.data.slice(4));
    try {
      await call('deleteMessage', { chat_id: cq.message.chat.id, message_id: id });
      return 'Файл удалён';
    } catch {
      await send(cq.message.chat.id, 'Не получилось удалить файл. Удалите его вручную: нажмите на сообщение и выберите «Удалить».');
      return undefined;
    }
  }

  async function onMessage(m) {
    const chatId = m.chat.id;
    const text = m.text ?? '';
    const cmd = /^\/(\w+)(?:@(\w+))?(?:\s+(\S+))?/.exec(text);
    const forMe = cmd && (!cmd[2] || cmd[2].toLowerCase() === String(botUsername).toLowerCase());
    if (m.chat.type !== 'private') {
      if (forMe) await send(chatId, `Я работаю в личных сообщениях: https://t.me/${botUsername}`);
      return;
    }
    if (m.document || m.photo || m.contact) return fileReply(chatId, m.message_id);
    if (!cmd || !forMe) {
      if (quick.has(chatId) && !cmd) return quickAnswer(chatId, text);
      return send(chatId, 'Выберите, с чего начать.', menu());
    }
    const [, name, , payload] = cmd;
    if (name === 'cancel') {
      return send(chatId, quick.delete(chatId) ? 'Расчёт отменён.' : 'Сейчас нечего отменять.');
    }
    quick.delete(chatId);
    switch (name) {
      case 'start': {
        if (payload === 'quick') return startQuick(chatId);
        if (payload === 'remind') return remind(chatId);
        const counts = decodeCounts(payload);
        return counts ? card(chatId, counts) : welcome(chatId);
      }
      case 'example': return example(chatId);
      case 'quick': return startQuick(chatId);
      case 'how': return send(chatId, HOW_TEXT, keyboard([web('Проверить свою базу')], [cb('Напомнить через 30 дней', 'remind')]));
      case 'remind': return remind(chatId);
      default: return send(chatId, 'Выберите, с чего начать.', menu());
    }
  }

  async function onCallback(cq) {
    let answer;
    try {
      const chatId = cq.message?.chat.id;
      if (chatId === undefined || cq.message.chat.type !== 'private') return;
      const data = cq.data ?? '';
      if (data.startsWith('q:')) answer = await recalc(cq);
      else if (data.startsWith('del:')) answer = await deleteFile(cq);
      else {
        quick.delete(chatId);
        if (data === 'example') await example(chatId);
        else if (data === 'quick') await startQuick(chatId);
        else if (data === 'how') await send(chatId, HOW_TEXT, keyboard([web('Проверить свою базу')], [cb('Напомнить через 30 дней', 'remind')]));
        else if (data === 'remind') await remind(chatId);
      }
    } finally {
      await call('answerCallbackQuery', { callback_query_id: cq.id, ...(answer && { text: answer }) }).catch((err) => log(`answerCallbackQuery: ${err.message}`));
    }
  }

  async function handleUpdate(update) {
    try {
      if (update.callback_query) await onCallback(update.callback_query);
      else if (update.message) await onMessage(update.message);
    } catch (err) {
      log(`Ошибка в обновлении ${update.update_id}: ${err.message}`);
    }
  }

  return { handleUpdate, runReminders };
}
