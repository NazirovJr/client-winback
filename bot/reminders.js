// Напоминания: одно на чат, хранятся в JSON { chatId: unixMs }.
import fs from 'node:fs';
import path from 'node:path';

export function createReminders(file) {
  const items = load();

  function load() {
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
      return Object.fromEntries(Object.entries(data).filter(([, at]) => Number.isFinite(at)));
    } catch {
      return {};
    }
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(items));
    fs.renameSync(tmp, file);
  }

  return {
    add(chatId, at) {
      const prev = items[chatId];
      items[chatId] = at;
      try { save(); } catch (err) {
        if (prev === undefined) delete items[chatId]; else items[chatId] = prev;
        throw err;
      }
    },
    get: (chatId) => items[chatId] ?? null,
    due: (now) => Object.entries(items).filter(([, at]) => at <= +now).map(([id, at]) => ({ chatId: Number(id), at })),
    remove(chatId) { if (delete items[chatId]) save(); },
  };
}
