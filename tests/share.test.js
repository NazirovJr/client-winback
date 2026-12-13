import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCounts, decodeCounts, bar, cardText, toTsv } from '../src/share.js';

const counts = { ok: 60, due: 18, risk: 14, lost: 63, booked: 5, unknown: 0 };

test('числа карточки переживают параметр /start', () => {
  const param = encodeCounts(counts);
  assert.match(param, /^[A-Za-z0-9_-]{1,64}$/);
  assert.deepEqual(decodeCounts(param), counts);
});

test('decodeCounts отклоняет чужие параметры', () => {
  for (const p of [undefined, '', 'quick', 'r_1_2', 'r_0_0_0_0_0_0', 'r_1_2_3_4_5_x', 'r_1_2_3_4_5_6_7']) assert.equal(decodeCounts(p), null);
});

test('bar: всегда десять квадратов, малые группы не теряются', () => {
  for (const c of [counts, { lost: 1 }, { ok: 1000, lost: 1 }, { ok: 1, due: 1, risk: 1, lost: 1, booked: 1, unknown: 1000 }]) {
    assert.equal([...bar(c)].length, 10);
  }
  assert.ok(bar({ ok: 1000, lost: 1 }).includes('🟥'));
  assert.equal(bar({}), '');
});

test('cardText: итог и только непустые группы', () => {
  const text = cardText(counts);
  assert.ok(text.startsWith('Кто пропал: 160 клиентов'));
  assert.ok(!text.includes('мало данных'));
});

test('toTsv: пробельные символы в ячейке становятся пробелом', () => {
  assert.equal(toTsv([['а\tб', 'в\r\nг', 5, null]]), 'а б\tв г\t5\t');
});

test('toTsv: формулы получают апостроф, телефоны и числа нет', () => {
  const row = ['=1+1', '@SUM(A1)', '+cmd', '-cmd', '+7 999 123-45-67', '+7(999)1234567', '-500', '- 5', 'Анна-Мария', "-5+cmd|' /C calc'!A0"];
  assert.deepEqual(toTsv([row]).split('\t'), ["'=1+1", "'@SUM(A1)", "'+cmd", "'-cmd", '+7 999 123-45-67', '+7(999)1234567', '-500', '- 5', 'Анна-Мария', "'-5+cmd|' /C calc'!A0"]);
});
