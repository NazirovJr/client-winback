// Связь с Telegram. Вне Telegram страница работает как обычный сайт, и внешний скрипт не загружается.
const SDK = 'https://telegram.org/js/telegram-web-app.js';
const params = new URLSearchParams(location.search);
const bot = params.get('bot') ?? '';

export const botName = /^[A-Za-z0-9_]{5,32}$/.test(bot) ? bot : '';
export const wantsDemo = params.get('demo') === '1';

let tg = null;
const supports = (version) => Boolean(tg?.isVersionAtLeast?.(version));

function loadSdk() {
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = SDK;
    script.onload = () => resolve(window.Telegram?.WebApp ?? null);
    script.onerror = () => resolve(null);
    // telegram.org бывает недоступен: страница не должна его ждать
    setTimeout(() => resolve(window.Telegram?.WebApp ?? null), 5000);
    document.head.append(script);
  });
}

function applyTheme() {
  document.documentElement.dataset.theme = tg.colorScheme;
  if (!supports('6.1')) return;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (supports('6.9')) tg.setHeaderColor(bg);
  tg.setBackgroundColor(bg);
}

export async function initTelegram({ onBack }) {
  if (!location.hash.includes('tgWebApp') && !window.TelegramWebviewProxy) return;
  tg = await loadSdk();
  if (!tg) return;
  tg.ready();
  tg.expand();
  if (supports('7.7')) tg.disableVerticalSwipes();
  applyTheme();
  tg.onEvent('themeChanged', applyTheme);
  if (supports('6.1')) tg.BackButton.onClick(onBack);
}

export function showBack(visible) {
  if (supports('6.1')) tg.BackButton[visible ? 'show' : 'hide']();
}

export function haptic() {
  if (supports('6.1')) tg.HapticFeedback.selectionChanged();
}

export function openLink(url) {
  if (tg && url.startsWith('https://t.me/')) tg.openTelegramLink(url);
  else if (tg && url.startsWith('https://')) tg.openLink(url);
  else if (url.startsWith('tel:')) location.href = url;
  else window.open(url, '_blank', 'noopener');
}

// Возврат в чат с ботом: параметр приходит ему как /start <param>.
export function openBot(param) {
  openLink(`https://t.me/${botName}?start=${param}`);
  if (tg) setTimeout(() => tg.close(), 300);
}
