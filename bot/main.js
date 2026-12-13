import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApi, poll } from './telegram.js';
import { COMMANDS, appLink, createHandlers, isHttps } from './handlers.js';
import { createReminders } from './reminders.js';
import { createServer } from './server.js';

const env = process.env;
const root = fileURLToPath(new URL('..', import.meta.url));

if (!env.BOT_TOKEN) {
  console.error('Не задан BOT_TOKEN. Скопируйте .env.example в .env и впишите токен, который выдал @BotFather.');
  process.exit(1);
}

const api = createApi({ token: env.BOT_TOKEN, root: env.TELEGRAM_API_ROOT || undefined });
let me;
try {
  me = await api.call('getMe');
} catch (err) {
  console.error(`Не удалось войти в Telegram: ${err.message}. Проверьте BOT_TOKEN.`);
  process.exit(1);
}

const webAppUrl = env.WEBAPP_URL ?? '';
const webOk = isHttps(webAppUrl);
if (!webOk) console.warn('WEBAPP_URL не задан или не https: кнопки окна проверки отключены. Укажите https-адрес папки app/ в .env.');

const reminders = createReminders(env.REMINDERS_FILE || path.join(root, 'data', 'reminders.json'));
const handlers = createHandlers({ api, webAppUrl, botUsername: me.username, reminders });

await api.call('setMyCommands', { commands: COMMANDS }).catch((err) => console.warn(`setMyCommands: ${err.message}`));
if (webOk) {
  await api.call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Проверить базу', web_app: { url: appLink(webAppUrl, me.username) } } })
    .catch((err) => console.warn(`setChatMenuButton: ${err.message}`));
}

const server = createServer({ root });
const port = env.PORT === undefined || env.PORT === '' ? 8080 : Number(env.PORT);
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, resolve); })
  .catch((err) => { console.error(`Не удалось запустить сервер на порту ${port}: ${err.message}`); process.exit(1); });

const stop = new AbortController();
const tick = () => handlers.runReminders().catch((err) => console.error(`Напоминания: ${err.message}`));
const timer = setInterval(tick, 60_000);
tick();

const polling = poll({ api, onUpdate: handlers.handleUpdate, signal: stop.signal });
console.log(`Бот @${me.username} запущен, сервер на порту ${server.address().port}`);

async function shutdown() {
  if (stop.signal.aborted) return;
  console.log('Останавливаюсь…');
  stop.abort();
  clearInterval(timer);
  server.close();
  server.closeAllConnections();
  await polling;
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
