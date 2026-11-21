import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';

const iso = await startIsolated({ browser: false });
const route = '/api/archive-work';
const item = { id: randomUUID(), title: '<本机归档>', text: '小鱼 🐳\n原文 <b>保留</b>' };
const inbox = join(iso.dataDir, '.state', 'archive-work', 'inbox', `${item.id}.json`);

async function request(path, status, options) {
  const response = await fetch(iso.base + path, { signal: AbortSignal.timeout(10000), ...options });
  const text = await response.text();
  assert.equal(response.status, status, `${path} returned ${response.status}: ${text.slice(0, 120)}`);
  return text;
}
const get = async (path, status = 200, options) => JSON.parse(await request(path, status, options));
const post = (body, status = 200, headers) => get(route, status, {
  method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers },
});

try {
  const page = await request('/', 200);
  assert.match(page, /id="archiveWorkPanel"/);
  assert.match(page, /src="\/ui\/archive-work\.js"/);
  await request('/ui/archive-work.js', 200);
  assert.deepEqual(await get(route), { items: [] });
  await get(`${route}/${item.id}`, 404);
  await get(`${route}/invalid`, 400);
  await get(route, 405, { method: 'PUT' });
  await get(route, 415, { method: 'POST', body: '{}' });
  await get(route, 400, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  await post({ ...item, deliver: 'true' }, 400);
  await post({ ...item, deliver: true }, 403, { Origin: 'https://example.invalid' });
  await get(route, 403, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  assert.deepEqual(await get(route), { items: [] });
  console.log('[ok] 页面入口、参数校验和同源限制');

  const saved = await post(item);
  assert.equal(saved.receipt, null);
  assert.equal(saved.sha256, createHash('sha256').update(item.text).digest('hex'));
  await assert.rejects(readFile(inbox), { code: 'ENOENT' });
  assert.deepEqual(await post(item), saved);
  assert.equal((await get(`${route}/${item.id}`)).text, item.text);
  await post({ ...item, text: '不同正文', deliver: true }, 409);
  await assert.rejects(readFile(inbox), { code: 'ENOENT' });
  const delivered = await post({ ...item, deliver: true }, 200, { Origin: iso.base });
  assert.equal(delivered.receipt.destination, 'inbox');
  assert.equal(delivered.receipt.sha256, saved.sha256);
  assert.deepEqual(await post({ ...item, deliver: true }), delivered);
  assert.deepEqual((await get(route)).items, [delivered]);
  assert.equal(JSON.parse(await readFile(inbox, 'utf8')).text, item.text);
  console.log('[ok] 无授权零投递、原文读回、冲突保护和授权回执');

  const long = '\u0001'.repeat(1024 * 1024);
  assert.equal((await post({ id: randomUUID(), title: '传输边界', text: long })).bytes, long.length);
  await post({ id: randomUUID(), title: '正文超限', text: 'a'.repeat(long.length + 1) }, 400);
  await post({ id: randomUUID(), title: '传输超限', text: long.repeat(2) }, 413);
  console.log('[ok] 正文与 JSON 转义后的请求大小上限');
} finally {
  await iso.stop();
}
