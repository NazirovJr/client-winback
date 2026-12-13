// Раздаёт мини-приложение: только app/ и src/ (приложение импортирует ../src/core.js).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const PUBLIC = ['app', 'src'];
const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function createServer({ root = ROOT } = {}) {
  const base = path.resolve(root);

  function reply(res, status, body = '', headers = {}) {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', ...headers });
    res.end(body);
  }

  async function handle(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
    const q = req.url.indexOf('?');
    const rawPath = q < 0 ? req.url : req.url.slice(0, q);
    const search = q < 0 ? '' : req.url.slice(q);
    if (rawPath === '/health') return reply(res, 200, 'ok');
    if (rawPath === '/') return reply(res, 302, '', { Location: `/app/${search}` });

    let pathname;
    try { pathname = decodeURIComponent(rawPath); } catch { return reply(res, 400, 'Bad Request'); }
    const segments = pathname.slice(1).split('/');
    const bad = !pathname.startsWith('/') || segments.some((s, i) => (s === '' && i < segments.length - 1) || s.startsWith('.') || /[:\\\0]/.test(s));
    if (bad || !PUBLIC.includes(segments[0])) return reply(res, 404, 'Not Found');
    if (segments.length === 1) return reply(res, 302, '', { Location: `/${segments[0]}/${search}` });
    if (segments.at(-1) === '') segments[segments.length - 1] = 'index.html';

    let real;
    try {
      real = await fs.promises.realpath(path.join(base, ...segments));
      const dir = await fs.promises.realpath(path.join(base, segments[0]));
      if (!real.startsWith(dir + path.sep) || !(await fs.promises.stat(real)).isFile()) return reply(res, 404, 'Not Found');
    } catch {
      return reply(res, 404, 'Not Found');
    }
    const { size } = await fs.promises.stat(real);
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(real).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch(() => { if (!res.headersSent) reply(res, 500, 'Server Error'); else res.destroy(); });
  });
}
