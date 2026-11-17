/**
 * HTTP 应用 —— 把路由和静态文件串起来。
 *
 * 一个请求的走向：
 *   1. 是 /api/* → 查路由表
 *   2. 不是 → 静态文件（前端）
 *   3. 都没有 → 404
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { match, list, count } from './router.mjs';
import { json, cors, mimeOf } from './http.mjs';
import { info, warn, error as logError } from '../obs/log.mjs';

/* 路由模块：import 即注册 */
import './routes/health.mjs';
import './routes/chat.mjs';
import './routes/sessions.mjs';
import './routes/models.mjs';
import './routes/settings.mjs';
import './routes/tools.mjs';
import './routes/traces.mjs';
import './routes/skin.mjs';
import './routes/agents.mjs';
import './routes/files.mjs';

/**
 * 创建 HTTP 服务。
 * @param {object} o
 * @param {string} o.uiDir 前端构建产物目录
 */
export function createApp({ uiDir }) {
  const server = createServer(async (req, res) => {
    const started = Date.now();
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(res, 400, { ok: false, error: 'URL 不合法' });
    }
    const pathname = decodeURIComponent(url.pathname);

    cors(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    /* ---- API ---- */
    if (pathname.startsWith('/api/')) {
      const hit = match(req.method, pathname);
      if (!hit) {
        info('http', 'api_miss', { m: req.method, p: pathname });
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '没有这个接口：' + pathname }));
        return;
      }
      try {
        await hit.handler(req, res, hit.params);
        /* status 必须记：只看 ms 看不出 4xx/5xx，实测踩过 */
        const status = res.statusCode || 200;
        const lv = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        const log = lv === 'error' ? logError : info;
        if (lv === 'warn') warn('http', 'api', { m: req.method, p: pathname, status, ms: Date.now() - started });
        else log('http', 'api', { m: req.method, p: pathname, status, ms: Date.now() - started });
      } catch (e) {
        logError('http', 'api_failed', { m: req.method, p: pathname, err: e });
        if (!res.headersSent) json(res, 500, { ok: false, error: e.message || String(e) });
        else {
          try {
            res.end();
          } catch {
            /* noop */
          }
        }
      }
      return;
    }

    /* ---- 静态文件 ---- */
    try {
      /* 防目录穿越：规范化后必须还在 uiDir 里 */
      const safeRel = normalize(pathname).replace(/^([/\\])+/, '').replace(/\.\./g, '');
      let file = join(uiDir, safeRel || 'index.html');
      let st = await stat(file).catch(() => null);

      /* 目录 → index.html；找不到 → 回落到 SPA 入口 */
      if (st?.isDirectory()) {
        file = join(file, 'index.html');
        st = await stat(file).catch(() => null);
      }
      if (!st) {
        file = join(uiDir, 'index.html');
        st = await stat(file).catch(() => null);
      }
      if (!st) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('前端还没构建。跑 npm run build:ui');
        return;
      }

      const buf = await readFile(file);
      res.writeHead(200, {
        'Content-Type': mimeOf(file),
        'Content-Length': buf.length,
        'Cache-Control': extname(file) === '.html' ? 'no-store' : 'public, max-age=3600',
      });
      res.end(buf);
    } catch (e) {
      logError('http', 'static_failed', { p: pathname, err: e });
      res.writeHead(500).end('静态文件出错');
    }
  });

  server.on('clientError', (err, socket) => {
    try {
      socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    } catch {
      /* noop */
    }
  });

  return { server, routes: count(), list: list() };
}
