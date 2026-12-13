// Не даёт секретам и данным клиентов попасть в репозиторий.
// Без параметров смотрит файлы будущего коммита, с --all все файлы репозитория.
import { execFileSync } from 'node:child_process';

const FORBIDDEN = [
  [/(^|\/)\.env(?!\.example$)(\.|$)/i, 'файл с секретами'],
  [/\.(xlsx?|csv|tsv)$/i, 'таблица: в ней могут быть данные клиентов'],
  [/^(data|\.claude|\.serena)\//, 'локальные данные'],
];
const SECRETS = [
  [/\b\d{8,12}:[A-Za-z0-9_-]{30,}/, 'токен Telegram-бота'],
  [/\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})/, 'токен GitHub'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'закрытый ключ'],
];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const list = process.argv.includes('--all') ? ['ls-files', '-z'] : ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z'];
const files = git(...list).split('\0').filter(Boolean);

const problems = [];
for (const file of files) {
  for (const [re, why] of FORBIDDEN) if (re.test(file)) problems.push(`${file}: ${why}`);
  git('show', `:${file}`).split('\n').forEach((line, i) => {
    // само значение не печатаем: вывод может попасть в журнал
    for (const [re, why] of SECRETS) if (re.test(line)) problems.push(`${file}:${i + 1}: похоже на ${why}`);
  });
}

if (problems.length) {
  console.error(`Коммит остановлен:\n${problems.map((p) => `  ${p}`).join('\n')}\nУберите это из коммита: git restore --staged <файл>`);
  process.exit(1);
}
