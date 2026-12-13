import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CHECK = fileURLToPath(new URL('../.githooks/check.mjs', import.meta.url));
// Внутри хука git задаёт GIT_DIR и GIT_INDEX_FILE: без очистки тест работал бы с настоящим репозиторием.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));

function check(files, ...args) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kto-hook-'));
  const run = (cmd, a) => spawnSync(cmd, a, { cwd, env, encoding: 'utf8' });
  try {
    run('git', ['init', '-q']);
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
      fs.writeFileSync(path.join(cwd, name), text);
    }
    assert.equal(run('git', ['add', '-A', '-f']).status, 0);
    const { status, stderr } = run(process.execPath, [CHECK, ...args]);
    return { status, stderr };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

// Собираем по частям, чтобы проверка не остановила коммит с этим тестом.
const TOKEN = ['123456789', 'A'.repeat(35)].join(':');

test('проверка коммита: обычные файлы и .env.example проходят', () => {
  const r = check({ 'src/a.js': 'const t = "12:30";\n', '.env.example': 'BOT_TOKEN=\n', 'имя с пробелом.md': 'текст\n' });
  assert.deepEqual(r, { status: 0, stderr: '' });
  assert.equal(check({}).status, 0);
});

test('проверка коммита: токен найден, назван файл и строка, но само значение не показано', () => {
  for (const args of [[], ['--all']]) {
    const r = check({ 'bot/x.js': `// строка\nconst t = '${TOKEN}';\n` }, ...args);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /bot\/x\.js:2: похоже на токен Telegram-бота/);
    assert.ok(!r.stderr.includes(TOKEN));
  }
});

test('проверка коммита: .env, выгрузки и локальные папки не проходят', () => {
  for (const file of ['.env', '.env.local', 'bot/.env', 'клиенты.xlsx', 'export.CSV', 'data/reminders.json', '.claude/settings.json']) {
    const r = check({ [file]: 'x\n' });
    assert.equal(r.status, 1, file);
  }
});
