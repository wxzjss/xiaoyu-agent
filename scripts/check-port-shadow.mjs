#!/usr/bin/env node
/**
 * 【2026-12-25 晚·「打开小鱼Agent却是别人的网站」服务端侧防线门禁】
 *
 * 背景：武侠行项目（jinyong-mud/server/combined.js）的 SITE_PORT 默认也是 8788，
 * 绑 127.0.0.1:8788；小鱼开了手机配对时绑 0.0.0.0:8788 —— Windows 允许两者共存，
 * 但浏览器访问 127.0.0.1:8788 命中更具体的 127.0.0.1 那条 → 窗口变成别人的网页。
 * 安装版 Electron 是旧壳（electron/ 不进 sync-live），所以服务端自己补一道：
 * 绑上 0.0.0.0 之后 GET 127.0.0.1:port，标题不是「小鱼Agent」就关掉、抛 EADDRINUSE，
 * 让上层端口循环顺延到下一个端口。
 *
 * 真跑两件事（隔离实例，MINI_AGENT_DATA 指向 mkdtemp 临时目录）：
 *   ① 127.0.0.1:port 被别人的站点占着 → startServer 必须抛 EADDRINUSE（不是默默绑上）
 *   ② 没有占位 → 正常起，GET 回来标题必须是「小鱼Agent」
 *
 * 用法：node scripts/check-port-shadow.mjs
 */
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SERVER = join(ROOT, 'src', 'server.mjs');

let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

// ── 静态：守卫代码在（语义判据，不锁变量名）─────────────────────────────
const src = readFileSync(SERVER, 'utf8');
ok(/127\.0\.0\.1[^\n]{0,40}\/'/.test(src) && src.includes('<title>小鱼Agent</title>') && src.includes('shadowed on 127.0.0.1'),
  'server.mjs 有回环自证：GET 127.0.0.1:port 校验 <title>小鱼Agent</title>，不对就报 shadowed');
ok(/e\.code\s*=\s*'EADDRINUSE'/.test(src) && /await\s+close\(\)/.test(src),
  '自证失败先关自己、再抛 EADDRINUSE（上层端口循环才接得住）');

// ── 真跑：隔离数据目录 + 两个子进程场景 ──────────────────────────────────
const tmp = mkdtempSync(join(tmpdir(), 'xy-port-shadow-'));
mkdirSync(join(tmp, '.state'), { recursive: true });
writeFileSync(join(tmp, '.state', 'mobile.json'), JSON.stringify({ enabled: true, token: 'x'.repeat(40), createdAt: 1, lastSeenAt: 0, devices: [] }), 'utf8');
const child = join(tmp, 'child.mjs');
writeFileSync(child, `import { startServer } from 'file:///${SERVER.replace(/\\/g, '/')}';
const { config } = await import('file:///${join(ROOT, 'src', 'config.mjs').replace(/\\/g, '/')}');
if (config.dataDir !== process.env.MINI_AGENT_DATA) { console.log('BAD_ISOLATION ' + config.dataDir); process.exit(2); }
const mode = process.argv[2];
const port = Number(process.argv[3]);
try {
  const h = await startServer({ port, quiet: true, selfCheck: false });
  const t = await (await fetch(h.url + '/')).text();
  const title = (t.match(/<title>([^<]*)</) || [])[1] || '';
  console.log('STARTED port=' + h.port + ' title=' + title);
  try { await h.close(); } catch {}
  process.exit(0);
} catch (e) {
  console.log('REJECTED ' + (e.code || 'ERR') + ' ' + String(e.message || e));
  process.exit(e.code === 'EADDRINUSE' ? 0 : 1);
}
`, 'utf8');

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const runChild = (args) => new Promise((resolve) => {
  const env = { ...process.env, MINI_AGENT_DATA: tmp };
  delete env.XY_TEST_INSTANCE;
  const p = spawn(process.execPath, [child, ...args], { env, windowsHide: true });
  let out = '';
  p.stdout.on('data', (c) => { out += c; });
  p.stderr.on('data', (c) => { out += c; });
  p.on('close', (code) => resolve({ code, out }));
});

const blocker = http.createServer((q, s) => {
  s.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  s.end('<html><head><title>武侠行 · Mod 江湖客栈</title></head><body>fake</body></html>');
});

try {
  // ① 被占：127.0.0.1:port 上先挂一个「武侠行」占位站
  const p1 = await freePort();
  await new Promise((r) => blocker.listen(p1, '127.0.0.1', r));
  const r1 = await runChild(['shadow', String(p1)]);
  ok(r1.code === 0 && /REJECTED EADDRINUSE/.test(r1.out) && !/STARTED/.test(r1.out),
    '① 回环被占（0.0.0.0 仍可绑）→ 必须抛 EADDRINUSE，不能默默绑上', (r1.out || '').trim().slice(-300));
  await new Promise((r) => blocker.close(r));

  // ② 没占位：正常起，标题必须是「小鱼Agent」
  const p2 = await freePort();
  const r2 = await runChild(['normal', String(p2)]);
  ok(r2.code === 0 && /STARTED port=\d+ title=小鱼Agent/.test(r2.out),
    '② 没有占位 → 正常起，GET 回来标题是「小鱼Agent」', (r2.out || '').trim().slice(-300));
  ok(!/BAD_ISOLATION/.test(r1.out + r2.out), '子进程自证 config.dataDir === 临时目录（没碰主人真实数据）');
} finally {
  try { blocker.close(); } catch {}
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  ok(!existsSync(tmp), '临时目录已清理（rmSync 后复核）');
}

console.log('\n── 端口防劫持（服务端侧）：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + '──');
process.exit(fail ? 1 : 0);
