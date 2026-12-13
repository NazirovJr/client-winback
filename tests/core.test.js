import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUS, parseDelimited, parseDate, parseAmount, formatDay, detectColumns, buildVisits, resolveKeys, analyze,
  quickScenario, inControlGroup, compareGroups, plural, humanDays, everyPhrase, firstName, phoneForLink, makeSnapshot, compareThreshold, recentChange, messages,
} from '../src/core.js';

const day = (s) => parseDate(s);
const TODAY = day('2026-12-13');

// Клиент с визитами за `ago` дней до сегодня.
const visitsOf = (name, agos, extra = {}) => agos.map((ago) => ({
  client: name, key: name.toLowerCase(), day: TODAY - ago, amount: 1000, service: 'Стрижка', phone: '', ...extra,
}));

test('parseDelimited: разделители, кавычки, BOM', () => {
  assert.deepEqual(parseDelimited('﻿а;б\r\n"x;y";"он ""сказал"""\r\n\r\n'), [['а', 'б'], ['x;y', 'он "сказал"']]);
  assert.deepEqual(parseDelimited('a\tb\n1\t2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseDelimited('a,b,c\n1,2,3'), [['a', 'b', 'c'], ['1', '2', '3']]);
});

test('parseDate: форматы', () => {
  assert.equal(formatDay(day('2026-03-05')), '05.03.2026');
  assert.equal(formatDay(day('05.03.2026')), '05.03.2026');
  assert.equal(formatDay(day('5/3/26')), '05.03.2026');
  assert.equal(formatDay(day('05.03.2026 14:30')), '05.03.2026');
  assert.equal(formatDay(day('2026-03-05T10:00:00')), '05.03.2026');
  assert.equal(formatDay(day('12 марта 2026')), '12.03.2026');
  assert.equal(formatDay(day('12 мая 2026')), '12.05.2026');
  assert.equal(formatDay(day('3 май 2026 г.')), '03.05.2026');
  assert.equal(formatDay(day('1 августа 2026')), '01.08.2026');
  assert.equal(day('31.02.2026'), null);
  assert.equal(day('Иванова'), null);
  assert.equal(day(''), null);
  assert.equal(day('1900'), null);
});

test('parseAmount', () => {
  assert.equal(parseAmount('1 900 ₽'), 1900);
  assert.equal(parseAmount('1 900,50 руб.'), 1900.5);
  assert.equal(parseAmount('2,400.00'), 2400);
  assert.equal(parseAmount('2400'), 2400);
  assert.equal(parseAmount('1.234,56'), 1234.56);
  assert.equal(parseAmount('2,400'), 2400);
  assert.equal(parseAmount('2.400'), 2400);
  assert.equal(parseAmount('1.234.567'), 1234567);
  assert.equal(parseAmount('1,234,567.5'), 1234567.5);
  assert.equal(parseAmount('2400.125'), 2400.125);
  assert.equal(parseAmount('0.125'), 0.125);
  assert.equal(parseAmount('12 500 ₽'), 12500);
  assert.equal(parseAmount('-500'), -500);
  assert.equal(parseAmount('-2,400'), -2400);
  assert.equal(parseAmount('1.2.3'), null);
  assert.equal(parseAmount('бесплатно'), null);
  assert.equal(parseAmount(''), null);
});

test('detectColumns: по заголовкам', () => {
  const rows = [
    ['Клиент', 'Телефон', 'Дата визита', 'Услуга', 'Сумма', 'Статус'],
    ['Анна Иванова', '+7 900 555-11-22', '01.11.2026', 'Маникюр', '1900', 'Пришёл'],
  ];
  const { map, dataStart } = detectColumns(rows);
  assert.deepEqual(map, { client: 0, phone: 1, date: 2, service: 3, amount: 4, status: 5 });
  assert.equal(dataStart, 1);
});

test('detectColumns: без заголовков, по содержимому', () => {
  const names = ['Анна Иванова', 'Ольга Петрова', 'Мария Сидорова', 'Иван Кузнецов', 'Пётр Смирнов', 'Анна Иванова'];
  const rows = names.map((n, i) => [`0${i + 1}.11.2026`, n, i % 2 ? 'Маникюр' : 'Стрижка', String(1500 + i * 100)]);
  const { map, dataStart } = detectColumns(rows);
  assert.equal(dataStart, 0);
  assert.equal(map.date, 0);
  assert.equal(map.client, 1);
  assert.equal(map.amount, 3);
});

test('тёзки с разными телефонами — разные клиенты', () => {
  const at = (client, phone) => ({ client, phone, day: TODAY });
  const keys = (list) => resolveKeys(list).map((v) => v.key);
  const [a, b, same, unknown] = keys([at('Анна', '+7 912 000-00-01'), at('Анна', '+7 912 000-00-02'), at('анна ', '8 (912) 000-00-01'), at('Анна', '')]);
  assert.notEqual(a, b);
  assert.equal(a, same);
  assert.equal(unknown, 'анна'); // чей это визит, неизвестно: ни к кому не приписываем
  const [known, noPhone] = keys([at('Вера', '89120000003'), at('Вера', '')]);
  assert.equal(known, noPhone);
});

test('buildVisits: пропуски и отмены', () => {
  const rows = [
    ['Анна Иванова', '01.11.2026', '1900', 'Пришёл'],
    ['Анна  ИВАНОВА', '20.11.2026', '1900', 'Отменён'],
    ['', '02.11.2026', '100', ''],
    ['Ольга', 'вчера', '100', ''],
    ['Алёна', '03.11.2026', '', ''],
  ];
  const { visits, skipped } = buildVisits(rows, { client: 0, date: 1, amount: 2, status: 3 });
  assert.equal(visits.length, 2);
  assert.deepEqual(skipped, { noDate: 1, noClient: 1, cancelled: 1 });
  assert.equal(visits[1].key, 'алена');
});

test('analyze: статусы по своему интервалу', () => {
  const visits = [
    ...visitsOf('Вовремя', [100, 70, 40, 10]),
    ...visitsOf('Пора', [120, 90, 60, 30]),
    ...visitsOf('Риск', [140, 110, 80, 50]),
    ...visitsOf('Потерян', [160, 130, 100, 70]),
    ...visitsOf('Записан', [150, 120, 90, 60]), ...visitsOf('Записан', [-5]),
    ...visitsOf('Новичок', [20]),
  ];
  const { clients, summary } = analyze(visits, { today: TODAY });
  const by = Object.fromEntries(clients.map((c) => [c.name, c]));
  assert.equal(by['Вовремя'].status, STATUS.ok);
  assert.equal(by['Пора'].status, STATUS.due);
  assert.equal(by['Риск'].status, STATUS.risk);
  assert.equal(by['Потерян'].status, STATUS.lost);
  assert.equal(by['Записан'].status, STATUS.booked);
  assert.equal(by['Пора'].interval, 30);
  assert.equal(by['Пора'].intervalSource, 'own');
  assert.equal(by['Пора'].daysSince, 30);
  assert.equal(by['Риск'].avgCheck, 1000);
  // Свой интервал есть у пятерых → медиана базы 30 применяется к новичку.
  assert.equal(summary.baseInterval, 30);
  assert.equal(by['Новичок'].interval, 30);
  assert.equal(by['Новичок'].status, STATUS.ok);
  assert.equal(summary.clients, 6);
  assert.equal(summary.tooSmall, true);
  assert.equal(summary.counts[STATUS.lost], 1);
});

test('analyze: без общего интервала одиночный визит — «мало данных»', () => {
  const { clients } = analyze([...visitsOf('Один', [200]), ...visitsOf('Два', [90, 30])], { today: TODAY });
  assert.ok(clients.every((c) => c.status === STATUS.unknown));
});

test('analyze: интервал — среднее трёх последних промежутков', () => {
  const { clients } = analyze(visitsOf('Клиент', [300, 100, 80, 50, 20]), { today: TODAY });
  assert.equal(clients[0].interval, 27); // (20+30+30)/3
});

test('analyze: клиент только с будущими визитами не попадает в базу', () => {
  const { clients } = analyze([...visitsOf('Будущий', [-3]), ...visitsOf('Был', [10])], { today: TODAY });
  assert.deepEqual(clients.map((c) => c.name), ['Был']);
});

test('analyze: возврат после первого визита', () => {
  const visits = [];
  for (let i = 0; i < 6; i++) visits.push(...visitsOf(`Постоянный ${i}`, [300, 270, 240, 210]));
  for (let i = 0; i < 4; i++) visits.push(...visitsOf(`Разовый ${i}`, [200]));
  visits.push(...visitsOf('Свежий', [5]));
  const { summary } = analyze(visits, { today: TODAY });
  assert.equal(summary.secondVisit.windowDays, 90);
  assert.equal(summary.secondVisit.eligible, 10);
  assert.equal(summary.secondVisit.returned, 6);
  assert.equal(summary.secondVisit.rate, 0.6);
});

test('quickScenario', () => {
  const r = quickScenario({ newPerMonth: 40, returnedPerMonth: 12, avgCheck: 2000, visitsPerYear: 6, targetRate: 0.4 });
  assert.equal(r.rate, 0.3);
  assert.equal(r.lostPerMonth, 28);
  assert.equal(Math.round(r.extraClients), 4);
  assert.equal(Math.round(r.extraPerYear), 4 * 2000 * 6 * 12);
});

test('inControlGroup: устойчив и близок к доле', () => {
  const keys = Array.from({ length: 2000 }, (_, i) => `клиент ${i}`);
  const share = keys.filter((k) => inControlGroup(k, 15)).length / keys.length;
  assert.ok(share > 0.11 && share < 0.19, `доля ${share}`);
  assert.equal(inControlGroup('анна', 15), inControlGroup('анна', 15));
  assert.equal(inControlGroup('анна', 0), false);
});

test('compareGroups: считает вернувшихся после снимка', () => {
  const snapshot = { day: TODAY - 40, test: ['а', 'б', 'в'], control: ['г', 'д'] };
  const v = (key, ago) => ({ client: key, key, day: TODAY - ago, amount: 0, service: '', phone: '' });
  const r = compareGroups(snapshot, [v('а', 10), v('а', 5), v('б', 60), v('г', 1), v('д', 40), v('в', -3)], TODAY);
  assert.equal(r.days, 40);
  assert.deepEqual(r.test, { total: 3, returned: 1 });
  assert.deepEqual(r.control, { total: 2, returned: 1 });
});

test('текстовые помощники', () => {
  assert.equal(plural(1, ['день', 'дня', 'дней']), 'день');
  assert.equal(plural(3, ['день', 'дня', 'дней']), 'дня');
  assert.equal(plural(11, ['день', 'дня', 'дней']), 'дней');
  assert.equal(plural(21, ['день', 'дня', 'дней']), 'день');
  assert.equal(humanDays(5), '5 дней');
  assert.equal(humanDays(35), '5 недель');
  assert.equal(everyPhrase(7), 'раз в неделю');
  assert.equal(everyPhrase(35), 'раз в 5 недель');
  assert.equal(firstName('Иванова Анна'), 'Анна');
  assert.equal(firstName('Анна Иванова'), 'Анна');
  const msgs = messages({ name: 'Анна Иванова', service: 'Маникюр', interval: 28, daysSince: 50, last: TODAY - 50 });
  assert.equal(msgs.length, 3);
  assert.ok(msgs.every((m) => m.text.includes('Анна') && m.title));
});

test('analyze: интервал, заданный вручную, работает, когда базы не хватает', () => {
  const { clients } = analyze(visitsOf('Один', [200]), { today: TODAY, fallbackInterval: 30 });
  assert.equal(clients[0].status, STATUS.lost);
  assert.equal(clients[0].intervalSource, 'base');
});

test('phoneForLink', () => {
  assert.equal(phoneForLink('8 (900) 555-01-02'), '+79005550102');
  assert.equal(phoneForLink('900 555 01 02'), '+79005550102');
  assert.equal(phoneForLink('+992 90 123 45 67'), '+992901234567');
  assert.equal(phoneForLink('12-34'), '');
});

test('detectColumns: сотрудник и дата создания не путаются с клиентом и визитом', () => {
  const rows = [
    ['ID', 'Дата создания записи', 'Дата визита', 'Имя сотрудника', 'Услуга', 'Имя клиента', 'Номер телефона клиента', 'Статус визита', 'Оплачено'],
    ['1', '01.11.2026 09:00', '05.11.2026 12:00', 'Мастер Ольга', 'Стрижка', 'Анна', '79005550102', 'Клиент пришел', '1500'],
    ['2', '02.11.2026 09:00', '06.11.2026 12:00', 'Мастер Ольга', 'Стрижка', 'Вера', '79005550103', 'Клиент не пришел', '0'],
  ];
  const { map, dataStart } = detectColumns(rows);
  assert.deepEqual(map, { client: 5, date: 2, amount: 8, service: 4, phone: 6, status: 7 });
  const { visits, skipped } = buildVisits(rows, map, dataStart);
  assert.deepEqual(visits.map((v) => v.client), ['Анна']);
  assert.equal(skipped.cancelled, 1);
});

test('makeSnapshot: только те, кому пора писать, без пересечения групп', () => {
  const visits = [...visitsOf('Вовремя', [100, 70, 40, 10])];
  for (let i = 0; i < 100; i++) visits.push(...visitsOf(`Пропал ${i}`, [160, 130, 100, 70]));
  const { clients } = analyze(visits, { today: TODAY });
  const s = makeSnapshot(clients, TODAY, 15);
  assert.equal(s.test.length + s.control.length, 100);
  assert.ok(s.control.length > 0);
  assert.ok(!s.test.some((k) => s.control.includes(k)));
  assert.equal(makeSnapshot(clients, TODAY, 0).control.length, 0);
});

test('compareThreshold: единый срок пропускает частых и зря тревожит редких', () => {
  const visits = [...visitsOf('Частый', [100, 86, 72, 58]), ...visitsOf('Редкий', [340, 250, 160, 70])];
  const { clients } = analyze(visits, { today: TODAY });
  assert.deepEqual(compareThreshold(clients, 60), { unseen: 1, falseAlarm: 1 });
});

test('recentChange: кто пропал и кто вернулся за месяц', () => {
  const visits = [
    ...visitsOf('Пропал недавно', [160, 130, 100, 70]),
    ...visitsOf('Вернулся', [200, 180, 160, 10]),
    ...visitsOf('Ходит', [130, 100, 70, 40, 10]),
  ];
  assert.deepEqual(recentChange(visits, { today: TODAY }), { newlyLost: 1, cameBack: 1 });
  assert.equal(recentChange(visitsOf('Новый', [60, 40, 20]), { today: TODAY }), null);
});

test('analyze: новичку подбираем срок его услуги, а не всей базы', () => {
  const of = (name, service, agos) => agos.map((ago) => ({ client: name, key: name, day: TODAY - ago, amount: 1000, service, phone: '' }));
  const visits = [];
  for (let i = 0; i < 6; i++) visits.push(...of(`Маникюр ${i}`, 'Маникюр', [80, 60, 40, 20]));
  for (let i = 0; i < 3; i++) visits.push(...of(`Окрашивание ${i}`, 'Окрашивание', [280, 190, 100, 10]));
  visits.push(...of('Новая', 'Окрашивание', [60]), ...of('Иная', 'Брови', [60]));
  const { clients, summary } = analyze(visits, { today: TODAY });
  const by = Object.fromEntries(clients.map((c) => [c.name, c]));
  assert.equal(summary.baseInterval, 20);
  assert.deepEqual([by['Новая'].interval, by['Новая'].intervalSource, by['Новая'].status], [90, 'service', STATUS.ok]);
  assert.deepEqual([by['Иная'].interval, by['Иная'].intervalSource, by['Иная'].status], [20, 'base', STATUS.lost]);
});

test('firstName: имена, похожие на фамилии', () => {
  for (const n of ['Марина', 'Ирина', 'Екатерина', 'Алина', 'Полина', 'Кристина', 'Ева', 'Лев', 'Константин', 'Валентин', 'Карина', 'Ян', 'Демьян', 'Вениамин', 'Мартин']) {
    assert.equal(firstName(`Иванова ${n}`), n);
    assert.equal(firstName(`${n} Иванова`), n);
    assert.equal(firstName(`Петров ${n} Сергеевич`), n);
  }
  assert.equal(firstName('Ёлкина Алина'), 'Алина');
});

test('analyze и recentChange переживают сотни тысяч визитов', () => {
  const visits = [];
  for (let i = 0; i < 70000; i++) {
    for (const ago of [400, 300, 100 + (i % 50)]) visits.push({ key: `c${i}`, name: `Клиент ${i}`, day: TODAY - ago, service: `s${i % 5}` });
    if (i < 20000) visits.push({ key: `c${i}`, name: `Клиент ${i}`, day: TODAY - 10 - (i % 5), service: `s${i % 5}` });
  }
  assert.ok(visits.length > 200000);
  const r = analyze(visits, { today: TODAY });
  assert.equal(r.summary.clients, 70000);
  assert.equal(r.summary.from, TODAY - 400);
  assert.ok(recentChange(visits, { today: TODAY }));
});

test('parseDelimited: титул, пустая строка и sep= не ломают выбор разделителя', () => {
  const body = 'Клиент;Дата;Сумма\nИванова Анна;05.03.2024;1500';
  assert.deepEqual(parseDelimited(`Отчёт по визитам\n\n${body}`), [['Отчёт по визитам'], ['Клиент', 'Дата', 'Сумма'], ['Иванова Анна', '05.03.2024', '1500']]);
  assert.deepEqual(parseDelimited('sep=;\na,b;c\n1,2;3'), [['a,b', 'c'], ['1,2', '3']]);
});

test('parseDelimited: пробел перед кавычкой и незакрытая кавычка', () => {
  assert.deepEqual(parseDelimited('а;б\n "x;y";z'), [['а', 'б'], ['x;y', 'z']]);
  assert.deepEqual(parseDelimited('а;"б\nв;г\nд;е'), [['а', '"б'], ['в', 'г'], ['д', 'е']]);
});

test('detectColumns: строка «Период» над заголовками не принимается за данные', () => {
  const rows = [
    ['Период', '01.03.2024 - 31.03.2024'],
    ['Клиент', 'Дата создания', 'Дата визита', 'Сумма'],
    ['Иванова Анна', '01.03.2024', '05.03.2024', '1500'],
    ['Петрова Ольга', '02.03.2024', '06.03.2024', '1800'],
  ];
  const { map, dataStart } = detectColumns(rows);
  assert.equal(dataStart, 2);
  assert.deepEqual([map.client, map.date, map.amount], [0, 2, 3]);
});

test('detectColumns: без заголовков диапазон дат в титуле не считается началом данных', () => {
  const rows = [
    ['Период', '01.03.2024 - 31.03.2024'],
    ['05.03.2024 14:30', 'Иванова Анна', '1500'],
    ['06.03.2024 10:00', 'Петрова Ольга', '1800'],
  ];
  assert.equal(detectColumns(rows).dataStart, 1);
});

test('«Фамилия» и «Имя» в разных колонках: клиент — «Фамилия Имя», тёзки не склеиваются', () => {
  const rows = [
    ['Фамилия', 'Имя', 'Отчество', 'Дата визита', 'Услуга', 'Сумма'],
    ['Иванова', 'Анна', 'Петровна', '05.03.2024', 'Маникюр', '1500'],
    ['Смирнова', 'Анна', 'Ивановна', '06.03.2024', 'Стрижка', '1800'],
  ];
  const { map, dataStart } = detectColumns(rows);
  assert.deepEqual(map, { client: 0, date: 3, amount: 5, service: 4, phone: -1, status: -1 });
  const { visits } = buildVisits(rows, map, dataStart);
  assert.deepEqual(visits.map((v) => v.client), ['Иванова Анна Петровна', 'Смирнова Анна Ивановна']);
  assert.equal(new Set(visits.map((v) => v.key)).size, 2);
});

test('phoneForLink: добавочный номер отбрасывается', () => {
  assert.equal(phoneForLink('+7 916 123 45 67 доб. 12'), '+79161234567');
  assert.equal(phoneForLink('8 (916) 123-45-67, вн. 345'), '+79161234567');
  assert.equal(phoneForLink('+7 916 123 45 67 ext 5'), '+79161234567');
  assert.equal(phoneForLink('+7 916 123 45 67#12'), '+79161234567');
  assert.equal(phoneForLink('+7 916 123 45 67 x12'), '+79161234567');
});

test('firstName и messages: имя из заглавных букв приводится к виду «Анна»', () => {
  assert.equal(firstName('ИВАНОВА АННА'), 'Анна');
  assert.equal(firstName('ИВАНОВА АННА-МАРИЯ'), 'Анна-Мария');
  for (const n of ['Амин', 'Ясин', 'Айдын', 'Эмин', 'Рамин']) assert.equal(firstName(`Иванов ${n}`), n);
  const text = messages({ name: 'ИВАНОВА АННА', daysSince: 40, interval: 30, intervalSource: 'own', service: '' })[0].text;
  assert.ok(text.startsWith('Анна, здравствуйте!'));
});

test('analyze: средний чек считается по дням, а не по строкам услуг', () => {
  // 10 дней назад три услуги по 1000, 40 дней назад одна на 1000: 4000 / 2 дня = 2000
  const v = [...visitsOf('Анна', [10, 10, 10, 40])];
  const [c] = analyze(v, { today: TODAY }).clients;
  assert.equal(c.avgCheck, 2000);
  assert.equal(c.total, 4000);
  assert.equal(c.visits, 2);
});

test('заголовок: титул с двумя похожими словами не побеждает настоящую шапку', () => {
  const rows = [
    ['Клиенты салона', 'Дата выгрузки: 01.04.2024'],
    ['Клиент', 'Телефон', 'Дата визита', 'Услуга', 'Сумма'],
    ['Иванова Анна', '+79161234567', '05.03.2024', 'Стрижка', '1500'],
    ['Петрова Мария', '+79161234568', '06.03.2024', 'Окрашивание', '4500'],
  ];
  const { map, dataStart } = detectColumns(rows);
  assert.deepEqual([dataStart, map.client, map.date, map.service, map.amount, map.phone], [2, 0, 2, 3, 4, 1]);
});

test('без заголовков: любые понятные форматы даты находят первую строку данных', () => {
  for (const date of ['05.03.2024', '5.3.24', '2024-03-05', '05/03/2024', '05.03.2024 14:30', '2024-03-05T10:00:00+03:00', '5 марта 2024', '5 марта 2024 г.', '05-03-2024']) {
    const rows = [['Иванова Анна', date, '1500'], ['Петрова Мария', date, '2500'], ['Сидорова Ольга', date, '900']];
    const { map, dataStart } = detectColumns(rows);
    assert.deepEqual([dataStart, map.date, map.client], [0, 1, 0], date);
  }
});
