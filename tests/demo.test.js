import test from 'node:test';
import assert from 'node:assert/strict';
import { demoRows, toCsv, DEMO_HEADER } from '../src/demo.js';
import { parseDate, parseDelimited, detectColumns, buildVisits, analyze, STATUS } from '../src/core.js';

const TODAY = parseDate('2026-12-13');

test('демо-данные воспроизводимы', () => {
  assert.deepEqual(demoRows(TODAY), demoRows(TODAY));
  assert.deepEqual(demoRows(TODAY)[0], DEMO_HEADER);
});

test('демо проходит весь путь: CSV → колонки → визиты → расчёт', () => {
  const rows = parseDelimited(toCsv(demoRows(TODAY)));
  const { map, dataStart } = detectColumns(rows);
  assert.deepEqual(map, { client: 0, phone: 1, date: 2, service: 3, amount: 4, status: 5 });
  const { visits, skipped } = buildVisits(rows, map, dataStart);
  assert.equal(skipped.noDate, 0);
  assert.ok(skipped.cancelled > 0);
  const { summary, clients } = analyze(visits, { today: TODAY });
  assert.equal(summary.tooSmall, false);
  assert.ok(summary.clients >= 140);
  for (const s of [STATUS.ok, STATUS.due, STATUS.risk, STATUS.lost, STATUS.booked]) {
    assert.ok(summary.counts[s] >= 3, `${s}: ${summary.counts[s]}`);
  }
  assert.ok(summary.secondVisit.rate > 0.3 && summary.secondVisit.rate < 0.7);
  assert.ok(clients.every((c) => c.phone));
});
