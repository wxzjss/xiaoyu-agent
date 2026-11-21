import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { fetchText } from './fetch-engine.mjs';

const limit = 12 * 1024 * 1024;
const page = '<title>QA</title><p>hello</p><link rel="next" href="/more">';
let markClosed;
const oversizedClosed = new Promise((resolve) => { markClosed = resolve; });
let markAbortStarted;
const abortStarted = new Promise((resolve) => { markAbortStarted = resolve; });
const server = createServer((req, res) => {
  switch (req.url) {
    case '/page':
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(page);
    case '/redirect':
      return res.writeHead(302, { location: '/page' }).end();
    case '/limit':
      res.setHeader('Content-Type', 'text/plain');
      return res.end(Buffer.alloc(limit, 97));
    case '/oversized':
      res.once('close', markClosed);
      res.write(Buffer.alloc(limit + 1, 97));
      return;
    case '/compressed':
      res.setHeader('Content-Encoding', 'gzip');
      return res.end(gzipSync(Buffer.alloc(limit + 1, 97)));
    case '/abort':
      res.write('partial');
      markAbortStarted();
      return;
    case '/slow':
      res.write('partial');
      return;
    default:
      return res.writeHead(404).end('missing');
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;

try {
  const found = await fetchText(base + '/redirect');
  assert.equal(found.title, 'QA');
  assert.match(found.text, /hello/);
  assert.equal(found.next, base + '/more');
  assert.equal(found.finalUrl, base + '/page');
  assert.equal((await fetchText(base + '/limit')).chars, limit);
  await assert.rejects(fetchText(base + '/oversized', { timeout: 5000 }), /12 MiB/);
  const closeDeadline = AbortSignal.timeout(5000);
  await Promise.race([oversizedClosed, once(closeDeadline, 'abort').then(() => {
    throw new Error('超限响应未关闭连接');
  })]);
  await assert.rejects(fetchText(base + '/compressed', { timeout: 5000 }), /12 MiB/);
  await assert.rejects(fetchText(base + '/slow', {
    timeout: 100,
    signal: new AbortController().signal,
  }), { name: 'TimeoutError' });
  const stop = new AbortController();
  const pending = fetchText(base + '/abort', { timeout: 5000, signal: stop.signal });
  await assert.rejects(Promise.race([pending, abortStarted.then(() => {
    stop.abort();
    return pending;
  })]), { name: 'AbortError' });
  await assert.rejects(fetchText(base + '/missing'), /HTTP 404/);
  console.log('抓取契约 7/7 通过');
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
