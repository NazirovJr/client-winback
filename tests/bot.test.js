import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApi, poll, TelegramError } from '../bot/telegram.js';
import { createHandlers } from '../bot/handlers.js';
import { createReminders } from '../bot/reminders.js';
import { createServer } from '../bot/server.js';
import { encodeCounts } from '../src/share.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 'https://example.com/app/';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kp-'));
const plain = (s) => s.replace(/[\u00a0\u202f]/g, ' ');

function setup({ webAppUrl = WEB, failures = {}, time = new Date('2026-12-13T10:00:00Z') } = {}) {
  const calls = [];
  const api = {
    calls,
    async call(method, params) {
      calls.push({ method, params });
      if (failures[method]) throw failures[method];
      return method === 'sendMessage' ? { message_id: calls.length } : true;
    },
  };
  const state = { time };
  const dir = tmp();
  const reminders = createReminders(path.join(dir, 'r.json'));
  const h = createHandlers({ api, webAppUrl, botUsername: 'testbot', reminders, now: () => state.time, log: () => {} });
  const chat = { id: 7, type: 'private' };
  let id = 100;
  return {
    api, calls, reminders, state, h,
    say: (text, extra = {}) => h.handleUpdate({ update_id: ++id, message: { message_id: ++id, chat, text, ...extra } }),
    press: (data, message_id = 55) => h.handleUpdate({ update_id: ++id, callback_query: { id: `cb${id}`, data, message: { message_id, chat } } }),
    sent: () => calls.filter((c) => c.method === 'sendMessage'),
    last: () => calls.filter((c) => c.method === 'sendMessage').at(-1).params,
    buttons: (p) => (p.reply_markup?.inline_keyboard ?? []).flat(),
  };
}

const quickRun = async (t, answers = ['40', '12', '2 500 ₽', '6']) => { await t.say('/quick'); for (const a of answers) await t.say(a); };

test('приветствие: коротко и четыре кнопки нужного типа', async () => {
  const t = setup();
  await t.say('/start');
  const p = t.last();
  assert.ok(p.text.split('\n').length <= 4);
  assert.match(p.text, /остаётся у вас/);
  const b = t.buttons(p);
  assert.deepEqual(b.map((x) => x.text), ['Проверить свою базу', 'Посмотреть на примере', 'Быстрый расчёт, 4 цифры', 'Как это считается']);
  assert.equal(new URL(b[0].web_app.url).searchParams.get('bot'), 'testbot');
  assert.equal(b[1].callback_data, 'example');
  assert.equal(p.parse_mode, undefined);
});

test('неверный параметр /start и произвольный текст дают меню', async () => {
  const t = setup();
  await t.say('/start r_1_2');
  assert.match(t.last().text, /кто из клиентов перестал приходить/);
  await t.say('привет');
  assert.equal(t.buttons(t.last()).length, 4);
});

test('пример: карточка, пометка, имена risk и кнопки', async () => {
  const t = setup();
  await t.press('example');
  const p = t.last();
  assert.match(p.text, /вымышленном салоне/);
  assert.match(p.text, /Кто пропал: \d+ клиент/);
  assert.ok((p.text.match(/^• .+обычно раз в .+прошло /gm) ?? []).length >= 2);
  const b = t.buttons(p);
  assert.equal(new URL(b[0].web_app.url).searchParams.get('demo'), '1');
  assert.equal(b[1].web_app.url, WEB + '?bot=testbot');
  assert.equal(b.at(-1).url, 'https://t.me/svpanov_bot?start=kto_propal');
  assert.ok(t.calls.some((c) => c.method === 'answerCallbackQuery'));
});

test('быстрый расчёт: весь путь, итог и кнопки +п.п.', async () => {
  const t = setup();
  await quickRun(t);
  const msgs = t.sent().map((c) => plain(c.params.text));
  assert.match(msgs[0], /1 из 4\..*Например: 40/s);
  assert.match(msgs[1], /2 из 4/);
  assert.match(msgs[2], /3 из 4/);
  assert.match(msgs[3], /4 из 4/);
  const res = plain(t.last().text);
  assert.match(res, /12 из 40 новых клиентов в месяц: 30%/);
  assert.match(res, /на 10 процентных пунктов больше \(до 40%\)/);
  assert.match(res, /ещё 4 клиента в месяц/);
  assert.match(res, /около 60 000 ₽/);
  assert.match(res, /арифметика на ваших цифрах, а не прогноз/);
  const b = t.buttons(t.last());
  assert.deepEqual(b.slice(0, 3).map((x) => x.callback_data), ['q:5:40:12:2500:6', 'q:10:40:12:2500:6', 'q:20:40:12:2500:6']);
  assert.ok(b.some((x) => x.text === 'Найти, кто именно пропал' && x.web_app));
  assert.ok(b.some((x) => x.text === 'Посчитать заново' && x.callback_data === 'quick'));
  assert.ok(b.some((x) => x.url === 'https://t.me/svpanov_bot?start=kto_propal'));

  const fresh = setup(); // новый «процесс»: состояние диалога пусто, кнопки всё равно работают
  await fresh.press('q:20:40:12:2500:6', 77);
  const edit = fresh.calls.find((c) => c.method === 'editMessageText');
  assert.equal(edit.params.message_id, 77);
  assert.match(plain(edit.params.text), /на 20 процентных пунктов больше \(до 50%\)/);
  assert.match(plain(edit.params.text), /ещё 8 клиентов в месяц/);
  assert.match(plain(edit.params.text), /120 000 ₽/);
  assert.equal(fresh.calls.at(-1).method, 'answerCallbackQuery');
  assert.equal(fresh.sent().length, 0);
});

test('быстрый расчёт: «примерно 30», числа с пробелами и ₽, ноль во втором ответе', async () => {
  const t = setup();
  await quickRun(t, ['примерно 30', '0', '1 200 р.', '4']);
  const res = plain(t.last().text);
  assert.match(res, /0 из 30 новых клиентов в месяц: 0%/);
  assert.match(res, /чеке 1 200 ₽/);
});

test('быстрый расчёт: ошибки ввода переспрашивают тот же вопрос', async () => {
  const t = setup();
  await t.say('/quick');
  const check = async (text, re, question) => {
    await t.say(text);
    assert.match(t.last().text, re, text);
    assert.match(t.last().text, new RegExp(`${question} из 4`), text);
  };
  await check('много', /Не вижу числа/, 1);
  await check('0', /больше нуля/, 1);
  await check('-5', /больше нуля/, 1);
  await check('99999999', /Многовато/, 1);
  await t.say('10');
  await check('11', /не может быть больше, чем новых: у вас их 10/, 2);
  await check('-1', /не меньше нуля/, 2);
  await t.say('3');
  await check('0', /больше нуля/, 3);
  await check('5000000', /Многовато/, 3);
  await t.say('1000');
  await check('500', /Многовато/, 4);
  await check('ноль', /Не вижу числа/, 4);
  await t.say('5');
  assert.match(t.last().text, /3 из 10 новых клиентов в месяц: 30%/);
});

test('быстрый расчёт: /cancel, цель не выше 100%, прибавлять некуда', async () => {
  const t = setup();
  await t.say('/quick');
  await t.say('10');
  await t.say('/cancel');
  assert.match(t.last().text, /отменён/);
  await t.say('5');
  assert.equal(t.buttons(t.last()).length, 4);
  await t.say('/cancel');
  assert.match(t.last().text, /нечего отменять/);

  await quickRun(t, ['20', '19', '1000', '12']);
  assert.match(plain(t.last().text), /Выше 100% не бывает.*Получается ещё 1 клиент в месяц/s);
  await quickRun(t, ['10', '10', '1000', '12']);
  assert.match(t.last().text, /прибавлять некуда/);
  assert.ok(!t.buttons(t.last()).some((b) => b.callback_data?.startsWith('q:')));
});

test('устаревшая или подделанная кнопка не падает', async () => {
  const t = setup();
  await t.press('q:10:40:50:2500:6');
  const ans = t.calls.at(-1);
  assert.equal(ans.method, 'answerCallbackQuery');
  assert.match(ans.params.text, /устарела/);
  assert.ok(!t.calls.some((c) => c.method === 'editMessageText'));
});

test('карточка r_…: текст, подпись, только url-кнопки', async () => {
  const t = setup();
  await t.say(`/start ${encodeCounts({ ok: 10, booked: 2, due: 3, risk: 4, lost: 5, unknown: 1 })}`);
  const p = t.last();
  assert.match(p.text, /Кто пропал: 25 клиентов/);
  assert.match(p.text, /Посчитано ботом «Кто пропал»: имён и телефонов здесь нет/);
  const b = t.buttons(p);
  assert.equal(b.length, 2);
  assert.ok(b.every((x) => x.url && !x.web_app && !x.callback_data));
  assert.equal(b[0].url, 'https://t.me/testbot?start=fwd');
  const share = new URL(b[1].url);
  assert.equal(share.origin + share.pathname, 'https://t.me/share/url');
  assert.equal(share.searchParams.get('url'), 'https://t.me/testbot?start=fwd');
  assert.equal(share.searchParams.get('text'), p.text);
});

test('документ, фото, контакт: не скачиваем, предлагаем окно и удаление', async () => {
  const t = setup();
  for (const extra of [{ document: { file_id: 'f' } }, { photo: [{ file_id: 'p' }] }, { contact: { phone_number: '1' } }]) {
    t.calls.length = 0;
    await t.say(undefined, extra);
    assert.ok(!t.calls.some((c) => /file/i.test(c.method)));
    const p = t.last();
    assert.match(p.text, /данные ваших клиентов/);
    const b = t.buttons(p);
    assert.ok(b[0].web_app);
    assert.match(b[1].callback_data, /^del:\d+$/);
  }
  const fileMsg = t.buttons(t.last())[1].callback_data.slice(4);
  t.calls.length = 0;
  await t.press(`del:${fileMsg}`);
  assert.deepEqual(t.calls[0], { method: 'deleteMessage', params: { chat_id: 7, message_id: Number(fileMsg) } });
  assert.equal(t.calls[1].params.text, 'Файл удалён');
});

test('удаление файла не вышло: просим удалить вручную', async () => {
  const t = setup({ failures: { deleteMessage: new TelegramError('Bad Request: message can\'t be deleted', { code: 400 }) } });
  await t.press('del:12');
  assert.match(t.last().text, /Удалите его вручную/);
});

test('напоминание: постановка, срабатывание, повтор и 403', async () => {
  const t = setup();
  await t.say('/start remind');
  assert.match(t.last().text, /Напомню 12\.01\.2027/);
  assert.equal(t.reminders.get(7), new Date('2026-12-13T10:00:00Z').getTime() + 30 * 864e5);
  await t.press('remind');
  assert.equal(t.reminders.due(Infinity).length, 1);

  t.calls.length = 0;
  await t.h.runReminders();
  assert.equal(t.calls.length, 0);
  t.state.time = new Date('2027-01-13T00:00:00Z');
  await t.h.runReminders();
  assert.equal(t.last().text, 'Прошло 30 дней. Выгрузите визиты заново и откройте проверку: увидите, кто вернулся.');
  assert.ok(t.buttons(t.last())[0].web_app);
  assert.equal(t.reminders.get(7), null);

  const blocked = setup({ failures: { sendMessage: new TelegramError('Forbidden: bot was blocked by the user', { code: 403 }) } });
  blocked.reminders.add(7, 1);
  await blocked.h.runReminders();
  assert.equal(blocked.reminders.get(7), null);

  const flaky = setup({ failures: { sendMessage: new TelegramError('Bad Gateway', { code: 502 }) } });
  flaky.reminders.add(7, 1);
  await flaky.h.runReminders();
  assert.equal(flaky.reminders.get(7), flaky.state.time.getTime() + 10 * 60 * 1000);
});

test('напоминания: пока проход идёт, новый ничего не отправляет', async () => {
  const t = setup();
  t.reminders.add(7, 1);
  let release;
  const gate = new Promise((r) => { release = r; });
  const orig = t.api.call;
  t.api.call = async (m, p) => { if (m === 'sendMessage') await gate; return orig(m, p); };
  const first = t.h.runReminders();
  await t.h.runReminders();
  release();
  await first;
  assert.equal(t.sent().length, 1);
  t.reminders.add(7, 1);
  await t.h.runReminders();
  assert.equal(t.sent().length, 2);
});

test('напоминания: сбой записи после отправки не повторяет отправку и не мешает остальным', async () => {
  const t = setup();
  const logs = [];
  const real = t.reminders;
  real.add(1, 1); real.add(2, 1);
  const flaky = { ...real, due: real.due, remove(id) { real.remove(id); if (id === 1) throw new Error('disk full'); } };
  const h = createHandlers({ api: t.api, webAppUrl: WEB, botUsername: 'testbot', reminders: flaky, now: () => t.state.time, log: (m) => logs.push(m) });
  await h.runReminders();
  assert.deepEqual(t.sent().map((c) => c.params.chat_id), [1, 2]);
  assert.ok(logs.some((m) => /disk full/.test(m)));
  await h.runReminders();
  assert.equal(t.sent().length, 2);
});

test('напоминания: add с ошибкой записи откатывается', () => {
  const dir = tmp();
  const file = path.join(dir, 'r.json');
  fs.mkdirSync(`${file}.${process.pid}.tmp`); // запись временного файла упадёт
  const r = createReminders(file);
  assert.throws(() => r.add(7, 5));
  assert.equal(r.get(7), null);
});

test('быстрый расчёт: «2,5 тыс», «3к», «т.р.» в чеке дают тысячи, «3 клиента» это 3', async () => {
  for (const [answer, check] of [['2,5 тыс', 2500], ['3к', 3000], ['3 тысячи', 3000], ['2 т.р.', 2000], ['3k', 3000], ['3 клиента', 3]]) {
    const t = setup();
    await quickRun(t, ['40', '12', answer, '6']);
    assert.ok(t.buttons(t.last()).some((b) => b.callback_data === `q:5:40:12:${check}:6`), answer);
  }
});

test('быстрый расчёт: два числа в одном ответе не склеиваются', async () => {
  const t = setup();
  await quickRun(t, ['40\n12', '5 10', '12 500', '6']);
  assert.ok(t.buttons(t.last()).some((b) => b.callback_data === 'q:5:40:5:12500:6'));
});

test('быстрый расчёт: брошенные расчёты не копятся без предела', async () => {
  const t = setup();
  const from = (id, text) => t.h.handleUpdate({ update_id: id, message: { message_id: id, chat: { id, type: 'private' }, text } });
  for (let id = 1; id <= 5001; id++) await from(id, '/quick');
  const before = t.sent().length;
  await from(1, '40');
  assert.equal(t.buttons(t.sent().at(-1).params).length, 4); // расчёт вытеснен: обычное меню
  await from(5001, '40');
  assert.match(t.sent().at(-1).params.text, /второй раз/);
  assert.equal(t.sent().length, before + 2);
});

test('напоминания: после сигнала остановки новые не отправляются', async () => {
  const t = setup();
  const stop = new AbortController();
  const h = createHandlers({ api: t.api, webAppUrl: WEB, botUsername: 'testbot', reminders: t.reminders, now: () => t.state.time, log: () => {}, signal: stop.signal });
  t.reminders.add(1, 1); t.reminders.add(2, 1);
  const orig = t.api.call;
  t.api.call = async (m, p) => { stop.abort(); return orig(m, p); };
  await h.runReminders();
  assert.deepEqual(t.sent().map((c) => c.params.chat_id), [1]);
  assert.equal(t.reminders.get(2), 1);
});

test('ответы людям не ждут долгого 429', async () => {
  const waits = [];
  let n = 0;
  const limited = async () => { n++; return Response.json({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 30 } }, { status: 429 }); };
  const api = createApi({ token: '55:abc', fetchImpl: limited, sleepImpl: async (ms) => waits.push(ms) });
  const logs = [];
  const h = createHandlers({ api, webAppUrl: WEB, botUsername: 'testbot', reminders: createReminders(path.join(tmp(), 'r.json')), log: (m) => logs.push(m) });
  await h.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: 7, type: 'private' }, text: '/start' } });
  assert.deepEqual([n, waits], [1, []]);
  assert.ok(logs.some((m) => /Too Many Requests/.test(m)));
});

test('хранилище напоминаний: битый файл, один чат — одно напоминание, нет временных файлов', () => {
  const dir = tmp();
  const file = path.join(dir, 'data', 'r.json');
  assert.deepEqual(createReminders(file).due(Infinity), []);
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, '{oops');
  const r = createReminders(file);
  assert.deepEqual(r.due(Infinity), []);
  r.add(1, 100);
  r.add(1, 200);
  r.add(2, 50);
  assert.deepEqual(createReminders(file).due(150), [{ chatId: 2, at: 50 }]);
  r.remove(2);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['r.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 1: 200 });
});

test('«Как это считается» содержит ключевые пункты', async () => {
  const t = setup();
  await t.say('/how');
  const text = t.last().text;
  for (const re of [/среднее трёх последних/, /полутора/, /YCLIENTS/, /не обещаем/]) assert.match(text, re);
});

test('без https-адреса нет ни одной web_app-кнопки', async () => {
  for (const webAppUrl of ['', null, 'http://example.com/app/']) {
    const t = setup({ webAppUrl });
    await t.say('/start');
    await t.press('example');
    await quickRun(t);
    await t.press('q:5:40:12:2500:6');
    await t.say('/how');
    await t.say('/start remind');
    await t.say(undefined, { document: {} });
    t.reminders.add(7, 1);
    await t.h.runReminders();
    const all = JSON.stringify(t.calls);
    assert.ok(!all.includes('web_app'), `webAppUrl=${webAppUrl}`);
    assert.ok(t.sent().length > 8);
  }
});

test('callback_data не длиннее 64 байт, в том числе на предельных числах', async () => {
  const t = setup();
  await t.say('/start');
  await t.press('example');
  await t.say('/how');
  await t.say(undefined, { document: {}, message_id: 99999999999 });
  await quickRun(t, ['10000', '10000', '1000000', '100']);
  await quickRun(t, ['10000', '9999', '999999', '99.9']);
  await t.say(`/start ${encodeCounts({ ok: 1 })}`);
  const data = t.sent().flatMap((c) => t.buttons(c.params)).filter((b) => b.callback_data);
  assert.ok(data.length >= 10, String(data.length));
  for (const b of data) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
});

test('группы: команда получает одну строку, остальное игнорируется', async () => {
  const t = setup();
  const group = { id: -5, type: 'supergroup' };
  const msg = (text) => t.h.handleUpdate({ update_id: 1, message: { message_id: 1, chat: group, text } });
  await msg('/start');
  assert.equal(t.calls.length, 1);
  assert.equal(t.last().text, 'Я работаю в личных сообщениях: https://t.me/testbot');
  assert.equal(t.last().reply_markup, undefined);
  t.calls.length = 0;
  await msg('просто текст');
  await msg('/start@otherbot');
  assert.equal(t.calls.length, 0);
});

test('ошибка в одном обновлении не мешает следующему', async () => {
  const t = setup({ failures: { sendMessage: new TelegramError('boom', { code: 500 }) } });
  await t.say('/start');
  await t.press('how');
  assert.ok(t.calls.some((c) => c.method === 'answerCallbackQuery'));
});

test('клиент API: токена нет в ошибках, 429 ждёт retry_after', async () => {
  const token = '123456:SECRET-token';
  const leaky = async (url) => { throw Object.assign(new TypeError(`fetch failed ${url}`), { cause: { code: 'ECONNREFUSED', message: url } }); };
  await assert.rejects(createApi({ token, fetchImpl: leaky }).call('getMe'), (e) => {
    assert.ok(!e.message.includes(token) && !String(e.stack).includes(token) && !e.cause);
    return e instanceof TelegramError && /ECONNREFUSED/.test(e.message);
  });
  const echo = async () => Response.json({ ok: false, error_code: 401, description: `Unauthorized ${token}` }, { status: 401 });
  await assert.rejects(createApi({ token, fetchImpl: echo }).call('getMe'), (e) => !e.message.includes(token) && e.code === 401);
  const html = async () => new Response('<html>', { status: 502 });
  await assert.rejects(createApi({ token, fetchImpl: html }).call('getMe'), (e) => e.code === 502);

  const waits = [];
  let n = 0;
  const limited = async () => (++n < 3
    ? Response.json({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 3 } }, { status: 429 })
    : Response.json({ ok: true, result: { id: 1 } }));
  const api = createApi({ token, fetchImpl: limited, sleepImpl: async (ms) => waits.push(ms) });
  assert.deepEqual(await api.call('getMe'), { id: 1 });
  assert.deepEqual(waits, [3000, 3000]);
});

test('polling: сдвигает offset, переживает сбой с паузой и останавливается по сигналу', async () => {
  const stop = new AbortController();
  const seen = [];
  const waits = [];
  const params = [];
  let n = 0;
  const api = {
    async call(method, p) {
      params.push(p);
      if (++n === 1 || n === 2) throw new TelegramError('Нет связи');
      if (n === 3) return [{ update_id: 5 }, { update_id: 6 }];
      stop.abort();
      return [];
    },
  };
  await poll({ api, signal: stop.signal, onUpdate: async (u) => { seen.push(u.update_id); if (u.update_id === 5) throw new Error('x'); }, log: () => {}, sleepImpl: async (ms) => waits.push(ms) });
  assert.deepEqual(waits, [1000, 2000]);
  assert.deepEqual(seen, [5, 6]);
  assert.equal(params[3].offset, 7);
  assert.deepEqual(params[0].allowed_updates, ['message', 'callback_query']);
  assert.ok(params[0].timeout >= 25 && params[0].timeout <= 30);
});

test('polling: при остановке подтверждает последний offset одним коротким запросом', async () => {
  const stop = new AbortController();
  const calls = [];
  const api = {
    async call(method, p, opts) {
      calls.push({ p, opts });
      if (calls.length === 1) return [{ update_id: 5 }, { update_id: 6 }];
      throw new Error('сеть');
    },
  };
  const handled = [];
  await poll({ api, signal: stop.signal, onUpdate: async (u) => { handled.push(u.update_id); stop.abort(); }, log: () => {} });
  assert.deepEqual(handled, [5]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].p, { offset: 6, timeout: 0, limit: 1 });
  assert.equal(calls[1].opts.timeoutMs, 3000);

  const idle = new AbortController();
  const n = [];
  await poll({ api: { async call(m, p) { n.push(p); idle.abort(); return []; } }, signal: idle.signal, onUpdate() {}, log: () => {} });
  assert.equal(n.length, 1);
});

// ---------- сервер ----------

async function withServer(fn) {
  const root = tmp();
  const put = (p, body) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), body); };
  put('app/index.html', '<h1>Привет</h1>');
  put('app/style.css', 'a{}');
  put('app/logo.svg', '<svg/>');
  put('app/pic.png', 'png');
  put('app/data.json', '{}');
  put('src/core.js', 'export {}');
  put('.env', 'BOT_TOKEN=secret');
  put('package.json', '{}');
  put('data/reminders.json', '{}');
  put('app/.hidden', 'x');
  const server = createServer({ root });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  // http.get не нормализует путь, в отличие от fetch
  const get = (p, method = 'GET') => new Promise((resolve, reject) => {
    http.request({ port: server.address().port, host: '127.0.0.1', path: p, method }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (c) => (body += c)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject).end();
  });
  try { await fn(get); } finally { server.close(); server.closeAllConnections(); }
}

test('сервер: отдаёт app/ и src/ с правильными типами и no-cache', () => withServer(async (get) => {
  const cases = [
    ['/app/', 'text/html; charset=utf-8', '<h1>Привет</h1>'],
    ['/app/index.html?bot=x', 'text/html; charset=utf-8'],
    ['/app/style.css', 'text/css; charset=utf-8'],
    ['/app/logo.svg', 'image/svg+xml; charset=utf-8'],
    ['/app/pic.png', 'image/png'],
    ['/app/data.json', 'application/json; charset=utf-8'],
    ['/src/core.js', 'text/javascript; charset=utf-8', 'export {}'],
  ];
  for (const [url, type, body] of cases) {
    const r = await get(url);
    assert.equal(r.status, 200, url);
    assert.equal(r.headers['content-type'], type, url);
    assert.equal(r.headers['cache-control'], 'no-cache');
    assert.equal(r.headers['x-frame-options'], undefined);
    if (body) assert.equal(r.body, body);
  }
  assert.equal((await get('/app/', 'HEAD')).body, '');
}));

test('сервер: health, редирект с сохранением query, методы', () => withServer(async (get) => {
  const h = await get('/health');
  assert.equal(h.status, 200);
  assert.equal(h.body, 'ok');
  const r = await get('/?bot=testbot&demo=1');
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/app/?bot=testbot&demo=1');
  assert.equal((await get('/')).headers.location, '/app/');
  assert.equal((await get('/app?x=1')).headers.location, '/app/?x=1');
  assert.equal((await get('/app/', 'POST')).status, 405);
}));

test('сервер: за пределы app/ и src/ не выйти', () => withServer(async (get) => {
  const paths = [
    '/.env', '/package.json', '/data/reminders.json', '/data/', '/bot/main.js',
    '/app/../.env', '/app/../package.json', '/app/%2e%2e/.env', '/app/%2E%2E/package.json',
    '/app/..%2f.env', '/app/%2e%2e%2f%2e%2e/.env', '/src/../data/reminders.json', '/app/..\\.env',
    '/app/.hidden', '/app/index.html::$DATA', '//app/index.html', '/app/%00', '/app/%zz',
    '/APP/index.html', '/app/missing.js', '/src/',
  ];
  for (const p of paths) {
    const r = await get(p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!r.body.includes('secret'), p);
  }
}));

// ---------- сквозная проверка ----------

test('сквозная: main.js против имитации Bot API: getMe, /start, быстрый расчёт до итога', async () => {
  const token = '555:E2E-TOKEN';
  const log = [];
  const script = ['/start', '/quick', '40', '12', '2 500', '6'].map((text, i) => ({
    update_id: i + 1, message: { message_id: i + 1, chat: { id: 9, type: 'private' }, text },
  }));
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c)).on('end', async () => {
      const method = req.url.split('/').pop();
      assert.equal(req.url.split('/')[1], `bot${token}`);
      const params = body ? JSON.parse(body) : {};
      log.push({ method, params });
      let result = true;
      if (method === 'getMe') result = { id: 1, is_bot: true, username: 'e2e_bot' };
      else if (method === 'sendMessage') {
        result = { message_id: log.length };
        if (/60 000/.test(params.text.replace(/[\u00a0\u202f]/g, ' '))) resolveDone();
      } else if (method === 'getUpdates') {
        result = script.filter((u) => u.update_id >= params.offset);
        if (!result.length) await new Promise((r) => setTimeout(r, 200));
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const dir = tmp();
  const child = spawn(process.execPath, [path.join(ROOT, 'bot', 'main.js')], {
    cwd: dir,
    env: { ...process.env, BOT_TOKEN: token, TELEGRAM_API_ROOT: `http://127.0.0.1:${fake.address().port}`, WEBAPP_URL: WEB, PORT: '0', REMINDERS_FILE: path.join(dir, 'r.json') },
    stdio: 'ignore',
  });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    await Promise.race([done, exited.then(() => { throw new Error('бот завершился раньше времени'); }), new Promise((_, rej) => setTimeout(() => rej(new Error('таймаут сквозной проверки')), 15000))]);
    const methods = log.map((c) => c.method);
    assert.deepEqual(methods.slice(0, 3), ['getMe', 'setMyCommands', 'setChatMenuButton']);
    assert.ok(methods.indexOf('getUpdates') > 2);
    const texts = log.filter((c) => c.method === 'sendMessage').map((c) => c.params.text);
    assert.match(texts[0], /кто из клиентов перестал приходить/);
    assert.match(texts[1], /1 из 4/);
    assert.match(texts.at(-1), /12 из 40/);
    const menu = log.find((c) => c.method === 'setChatMenuButton').params.menu_button;
    assert.equal(menu.web_app.url, 'https://example.com/app/?bot=e2e_bot');
  } finally {
    child.kill();
    await exited;
    fake.close();
    fake.closeAllConnections();
  }
});

test('main.js без BOT_TOKEN: понятная ошибка и код 1', async () => {
  const env = { ...process.env };
  delete env.BOT_TOKEN;
  const child = spawn(process.execPath, [path.join(ROOT, 'bot', 'main.js')], { cwd: tmp(), env, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (c) => (err += c));
  const code = await new Promise((r) => child.once('exit', r));
  assert.equal(code, 1);
  assert.match(err, /Не задан BOT_TOKEN/);
});

// имитация Bot API, где getMe отвечает по сценарию; возвращает { fake, calls, url }
async function fakeTelegram(getMeReplies, token) {
  const calls = [];
  const fake = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const method = req.url.split('/').pop();
      calls.push({ method, url: req.url, at: Date.now() });
      res.setHeader('content-type', 'application/json');
      if (method === 'getMe') {
        const code = getMeReplies[Math.min(calls.filter((c) => c.method === 'getMe').length, getMeReplies.length) - 1];
        res.statusCode = code;
        return res.end(JSON.stringify(code === 200 ? { ok: true, result: { id: 1, is_bot: true, username: 'e2e_bot' } } : { ok: false, error_code: code, description: 'x' }));
      }
      res.end(JSON.stringify({ ok: true, result: method === 'getUpdates' ? [] : true }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const close = () => { fake.close(); fake.closeAllConnections(); };
  return { calls, close, root: `http://127.0.0.1:${fake.address().port}` };
}

const runMain = (env) => {
  const dir = tmp();
  return spawn(process.execPath, [path.join(ROOT, 'bot', 'main.js')], {
    cwd: dir, stdio: 'ignore',
    env: { ...process.env, PORT: '0', REMINDERS_FILE: path.join(dir, 'r.json'), ...env },
  });
};

test('main.js: getMe при 502 повторяется, токен с пробелами по краям очищается', async () => {
  const f = await fakeTelegram([502, 200]);
  const child = runMain({ BOT_TOKEN: ' 555:TOKEN\n', TELEGRAM_API_ROOT: f.root });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    const deadline = Date.now() + 10000;
    while (!f.calls.some((c) => c.method === 'setMyCommands') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    const me = f.calls.filter((c) => c.method === 'getMe');
    assert.equal(me.length, 2);
    assert.ok(me[1].at - me[0].at >= 900);
    assert.ok(me.every((c) => c.url === '/bot555:TOKEN/getMe'));
    assert.equal(child.exitCode, null);
  } finally {
    child.kill();
    await exited;
    f.close();
  }
});

test('main.js: /health отвечает, пока Telegram недоступен', async () => {
  const probe = http.createServer();
  await new Promise((r) => probe.listen(0, '127.0.0.1', r));
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  const f = await fakeTelegram([502]);
  const child = runMain({ BOT_TOKEN: 't', TELEGRAM_API_ROOT: f.root, PORT: String(port) });
  const exited = new Promise((r) => child.once('exit', r));
  try {
    let body;
    for (const deadline = Date.now() + 5000; !body && Date.now() < deadline;) {
      body = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.text(), () => null);
      if (!body) await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(body, 'ok');
    assert.ok(!f.calls.some((c) => c.method !== 'getMe'));
  } finally {
    child.kill();
    await exited;
    f.close();
  }
});

test('main.js: при 401 от getMe выходит с кодом 1', async () => {
  const f = await fakeTelegram([401]);
  const child = runMain({ BOT_TOKEN: 'bad', TELEGRAM_API_ROOT: f.root });
  const code = await new Promise((r) => child.once('exit', r));
  f.close();
  assert.equal(code, 1);
  assert.equal(f.calls.filter((c) => c.method === 'getMe').length, 1);
});

test('main.js: SIGTERM во время работы завершает процесс с кодом 0 и освобождает порт', { skip: process.platform === 'win32' && 'сигналы на Windows не доставляются как на Linux' }, async () => {
  const f = await fakeTelegram([200]);
  const child = runMain({ BOT_TOKEN: 't', TELEGRAM_API_ROOT: f.root });
  const exited = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));
  const deadline = Date.now() + 10000;
  while (!f.calls.some((c) => c.method === 'getUpdates') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  child.kill('SIGTERM');
  const res = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
  if (res === 'timeout') child.kill('SIGKILL');
  f.close();
  assert.deepEqual(res, { code: 0, sig: null });
});

test('main.js: SIGTERM во время ожидания повтора getMe завершает процесс', { skip: process.platform === 'win32' && 'сигналы на Windows не доставляются как на Linux' }, async () => {
  const f = await fakeTelegram([500]);
  const child = runMain({ BOT_TOKEN: 't', TELEGRAM_API_ROOT: f.root });
  const exited = new Promise((r) => child.once('exit', (code, sig) => r({ code, sig })));
  while (!f.calls.length) await new Promise((r) => setTimeout(r, 50));
  child.kill('SIGTERM');
  const res = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 5000))]);
  f.close();
  assert.notEqual(res, 'timeout');
  assert.equal(res.code, 0);
});
