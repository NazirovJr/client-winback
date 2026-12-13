// Пример выгрузки: вымышленный салон. Строится от сегодняшней даты, чтобы пример не «старел».
import { formatDay } from './core.js';

const SERVICES = [
  { name: 'Маникюр с покрытием', every: 24, price: 1900, weight: 34 },
  { name: 'Стрижка женская', every: 50, price: 2400, weight: 18 },
  { name: 'Окрашивание', every: 75, price: 6200, weight: 18 },
  { name: 'Мужская стрижка', every: 30, price: 1300, weight: 16, male: true },
  { name: 'Коррекция бровей', every: 28, price: 1000, weight: 10 },
  { name: 'Педикюр', every: 40, price: 2600, weight: 10 },
];
const FEMALE = ['Анна', 'Мария', 'Елена', 'Ольга', 'Наталья', 'Екатерина', 'Татьяна', 'Ирина', 'Светлана', 'Юлия', 'Дарья', 'Алина', 'Виктория', 'Полина', 'Ксения', 'Марина', 'Вера', 'Софья', 'Диана', 'Камила'];
const MALE = ['Алексей', 'Дмитрий', 'Сергей', 'Андрей', 'Максим', 'Иван', 'Артём', 'Михаил', 'Роман', 'Тимур', 'Павел', 'Рустам'];
const SURNAMES = ['Иванов', 'Смирнов', 'Кузнецов', 'Попов', 'Соколов', 'Лебедев', 'Козлов', 'Новиков', 'Морозов', 'Петров', 'Волков', 'Соловьёв', 'Васильев', 'Зайцев', 'Павлов', 'Семёнов', 'Голубев', 'Виноградов', 'Богданов', 'Воробьёв', 'Фёдоров', 'Михайлов', 'Беляев', 'Тарасов', 'Белов', 'Комаров', 'Орлов', 'Киселёв', 'Макаров', 'Андреев'];

// Доли подобраны для наглядного примера, это не статистика рынка.
const SINGLE_SHARE = 0.42;
const DELAYS = [[0.52, 0.1, 0.9], [0.7, 1.05, 1.4], [0.85, 1.55, 1.9], [1, 2.05, 3.6]]; // [накопленная доля, от, до] в долях интервала

export const DEMO_HEADER = ['Клиент', 'Телефон', 'Дата визита', 'Услуга', 'Сумма', 'Статус'];

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function demoRows(today, { clients = 160, seed = 16 } = {}) {
  const rnd = mulberry32(seed);
  const between = (a, b) => a + rnd() * (b - a);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const totalWeight = SERVICES.reduce((s, x) => s + x.weight, 0);
  const pickService = () => {
    let r = rnd() * totalWeight;
    return SERVICES.find((s) => (r -= s.weight) < 0) ?? SERVICES[0];
  };

  const names = new Set();
  const records = [];
  while (names.size < clients) {
    const service = pickService();
    const name = service.male ? `${pick(MALE)} ${pick(SURNAMES)}` : `${pick(FEMALE)} ${pick(SURNAMES)}а`;
    if (names.has(name)) continue;
    names.add(name);
    // номера заведомо несуществующие
    const phone = `+7 900 555-${String(Math.floor(between(0, 100))).padStart(2, '0')}-${String(Math.floor(between(0, 100))).padStart(2, '0')}`;
    const interval = service.every * between(0.8, 1.35);
    const price = () => Math.round((service.price * between(0.9, 1.2)) / 50) * 50;
    const add = (day, status) => records.push({ day, row: [name, phone, formatDay(day), service.name, String(price()), status] });

    if (rnd() < SINGLE_SHARE) {
      add(today - Math.round(5 + 395 * rnd() ** 1.3), 'Пришёл');
      continue;
    }
    // Постоянный клиент: сначала выбираем, насколько он «опоздал», затем строим историю назад.
    const [, from, to] = DELAYS.find(((r) => ([limit]) => r < limit)(rnd()));
    let day = today - Math.max(1, Math.round(interval * between(from, to)));
    if (to <= 1 && rnd() < 0.15) add(today + Math.floor(between(1, 14)), 'Ожидает');
    for (let n = 2 + Math.floor(rnd() * 8); n > 0; n--) {
      add(day, 'Пришёл');
      if (rnd() < 0.03) add(day - Math.floor(between(2, 6)), 'Отменён');
      const pause = rnd() < 0.08 ? 2.2 : 1; // иногда человек пропадал и возвращался сам
      day -= Math.max(7, Math.round(interval * pause * between(0.85, 1.2)));
    }
  }
  return [DEMO_HEADER, ...records.sort((a, b) => a.day - b.day).map((r) => r.row)];
}

export function toCsv(rows) {
  const cell = (c) => (/[";\n]/.test(c) ? `"${String(c).replace(/"/g, '""')}"` : c);
  return '﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n');
}
