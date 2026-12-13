// Тонкий клиент Bot API без зависимостей. Токен есть в URL, поэтому в ошибки идут только наши тексты и description от Telegram (с вычисткой токена).
export const sleep = (ms, signal) => new Promise((resolve) => {
  if (signal?.aborted) return resolve();
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});

export class TelegramError extends Error {
  constructor(message, { code = 0, retryAfter = 0 } = {}) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function createApi({ token, root = 'https://api.telegram.org', fetchImpl = globalThis.fetch, sleepImpl = sleep }) {
  const scrub = (s) => String(s).split(token).join('***');

  // maxWaitMs: дольше этого при 429 не ждём, а сразу отдаём ошибку.
  async function call(method, params = {}, { signal, timeoutMs = 30000, maxWaitMs = 60000 } = {}) {
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(`${root}/bot${token}/${method}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(params),
          signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
        });
      } catch (err) {
        // исходное сообщение fetch может содержать URL с токеном, поэтому берём только код
        const code = /^[A-Z_]+$/.test(err?.cause?.code ?? '') ? `, ${err.cause.code}` : '';
        throw new TelegramError(signal?.aborted ? 'Запрос прерван' : `Нет связи с Telegram (${method}${code})`);
      }
      const data = await res.json().catch(() => null);
      if (data?.ok) return data.result;
      const retryAfter = Number(data?.parameters?.retry_after) || 0;
      const code = Number(data?.error_code) || res.status;
      const wait = Math.min(Math.max(retryAfter, 1), 60) * 1000;
      if (code === 429 && attempt < 2 && wait <= maxWaitMs) {
        await sleepImpl(wait, signal);
        continue;
      }
      throw new TelegramError(scrub(data?.description ?? `HTTP ${res.status}`), { code, retryAfter });
    }
  }

  return { call };
}

// Long polling: при сбоях сети пауза растёт 1, 2, 4 … 60 с; останавливается по signal.
export async function poll({ api, onUpdate, signal, timeout = 25, log = console.error, sleepImpl = sleep }) {
  let offset = 0;
  let confirmed = 0; // offset, который Telegram уже получил
  let failures = 0;
  while (!signal.aborted) {
    let updates;
    try {
      updates = await api.call('getUpdates', { offset, timeout, allowed_updates: ['message', 'callback_query'] }, { signal, timeoutMs: (timeout + 15) * 1000 });
      failures = 0;
      confirmed = offset;
    } catch (err) {
      if (signal.aborted) break;
      const wait = Math.min(60, 2 ** failures++);
      log(`getUpdates: ${err.message}. Повтор через ${wait} с`);
      await sleepImpl(wait * 1000, signal);
      continue;
    }
    for (const update of updates) {
      if (signal.aborted) break; // остальное придёт после перезапуска
      offset = update.update_id + 1;
      try { await onUpdate(update); } catch (err) { log(`Ошибка в обновлении ${update.update_id}: ${err.message}`); }
    }
  }
  // При остановке подтверждаем обработанное, иначе после перезапуска ответим второй раз
  if (offset > confirmed) {
    await api.call('getUpdates', { offset, timeout: 0, limit: 1 }, { signal: AbortSignal.timeout(3000), timeoutMs: 3000 }).catch(() => {});
  }
}
