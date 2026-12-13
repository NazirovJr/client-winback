// Карточка результата для пересылки: только числа по группам, без имён и телефонов.
// Мини-приложение кодирует их в параметр /start, бот разворачивает обратно в сообщение.
import { plural } from './core.js';

const ORDER = ['ok', 'booked', 'due', 'risk', 'lost', 'unknown'];

export const GROUPS = {
  ok: { icon: '🟩', label: 'в своём графике' },
  booked: { icon: '🟦', label: 'уже записаны' },
  due: { icon: '🟨', label: 'пора прийти' },
  risk: { icon: '🟧', label: 'задерживаются' },
  lost: { icon: '🟥', label: 'пропали' },
  unknown: { icon: '⬜', label: 'мало данных' },
};

export const encodeCounts = (counts) => `r_${ORDER.map((k) => counts[k] || 0).join('_')}`;

export function decodeCounts(param) {
  const m = /^r((?:_\d{1,6}){6})$/.exec(param ?? '');
  if (!m) return null;
  const values = m[1].slice(1).split('_').map(Number);
  const counts = Object.fromEntries(ORDER.map((k, i) => [k, values[i]]));
  return values.some((v) => v > 0) ? counts : null;
}

// Десять квадратов пропорционально группам (метод наибольших остатков); непустая группа получает хотя бы один.
export function bar(counts, size = 10) {
  const groups = ORDER.filter((k) => counts[k] > 0).map((k) => ({ k, n: counts[k] }));
  const total = groups.reduce((s, g) => s + g.n, 0);
  if (!total) return '';
  for (const g of groups) {
    g.exact = (g.n / total) * size;
    g.cells = Math.max(1, Math.floor(g.exact));
  }
  const sum = () => groups.reduce((s, g) => s + g.cells, 0);
  while (sum() < size) groups.reduce((a, b) => (b.exact - b.cells > a.exact - a.cells ? b : a)).cells++;
  while (sum() > size) groups.filter((g) => g.cells > 1).reduce((a, b) => (b.cells - b.exact > a.cells - a.exact ? b : a)).cells--;
  return groups.map((g) => GROUPS[g.k].icon.repeat(g.cells)).join('');
}

export function cardText(counts) {
  const total = ORDER.reduce((s, k) => s + (counts[k] || 0), 0);
  const lines = ORDER.filter((k) => counts[k] > 0).map((k) => `${GROUPS[k].icon} ${counts[k]} — ${GROUPS[k].label}`);
  return [`Кто пропал: ${total} ${plural(total, ['клиент', 'клиента', 'клиентов'])}`, bar(counts), '', ...lines].join('\n');
}

// Таблица для вставки в Excel: ячейки в одну строку, значения, похожие на формулу, с апострофом (имя вводит сам клиент).
const FORMULA = /^[=@]|^[+-](?![\d\s().,-]*$)/;
export const toTsv = (rows) => rows
  .map((r) => r.map((v) => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim();
    return FORMULA.test(s) ? `'${s}` : s;
  }).join('\t'))
  .join('\n');
