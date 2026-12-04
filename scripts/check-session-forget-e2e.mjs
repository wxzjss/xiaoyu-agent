import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/**
 * check-session-forget-e2e.mjs —— 【删会话这件事，走真实 HTTP，三张 per-session 表真的要清掉】
 *
 * 为什么在已有 31 条静态 + 44 条函数级门禁之外，还要一条端到端的
 *
 * `check-session-forget`（静态）：验「清单里有 9 项」「三处调用点都在」
 * `check-forget-presence`（函数级）：验「forget* 本身对不对、会不会误伤」
 *
 * 这两条合起来看着已经够了 —— 但它们都不碰真实链路：
 *   · 静态那条看的是源码文本；
 *   · 函数级那条直接 import 函数调，压根不走 `/api/sessions/delete`。
 *
 * 中间那一段（**请求进来 → 路由 → deleteSession → forgetEverything → 落盘**）
 * 没有任何门禁碰过。而 2026-11-30 抓到的缺陷正好住在这段里：
 * 清单散在三处手写、批量删除漏了人设、两项全库没有调用方。
 * **一个「函数写得很好但根本没人调」的清理函数，那两条都能全绿。**
 *
 * 所以这条只做一件事：真起服务、真发 POST、真看盘。
 *
 * 判据四组（每组都带「旁边那个会话不许被误伤」）：
 *   ① 删除请求真的返回 200
 *   ② 会话文件真的没了，旁边那个还在
 *   ③ fish-on / whale-on / session-overrides 三格：被删的那格没了、旁边那格值和原来一样
 *   ④ 批量删除走的是同一份清单（这是当年漏人设的那个入口）
 *
 * 环境纪律：
 *   · `MINI_AGENT_DATA` 指向临时目录，跑完核对真实目录三张表指纹没变（MEMORY 第 8 条）
 *   · 端口先探一个空闲的再用，避免和别的并发门禁抢（抢端口的红最难解释）
 *   · 子进程必须 kill 干净，否则下次跑会撞端口
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const REAL_STATE = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? '  —— ' + detail : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 真实目录三张表的指纹，跑完必须一模一样 */
function fingerprint(file) {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
  catch { return 'MISSING'; }
}

const REAL_FILES = ['fish-on.json', 'whale-on.json', 'session-overrides.json'];
const realBefore = {};
for (const f of REAL_FILES) realBefore[f] = fingerprint(path.join(REAL_STATE, f));

/** 让系统给一个空闲端口：绑 0 拿到号再关掉。比写死端口安全得多。 */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

/* ── 造隔离实例 ── */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'check-forget-e2e-'));
const SDIR = path.join(TMP, '.state', 'sessions');
fs.mkdirSync(SDIR, { recursive: true });

const DOOMED = 'e2eForgetMe1';
const KEEP = 'e2eKeepMe1';
function seedSession(id, title) {
  fs.writeFileSync(path.join(SDIR, id + '.json'), JSON.stringify({
    id, title, messages: [{ role: 'user', content: '测试' }],
    createdAt: Date.now(), updatedAt: Date.now(),
  }), 'utf8');
}
seedSession(DOOMED, '【测试会话】待删');
seedSession(KEEP, '【测试会话】保留');

/**
 * 【2026-12-04 加·「一个会话一堆文件」的夹具】
 *
 * 会话在 sessions/ 里不只有 `<id>.json` 一个文件。压缩摘要前留的底、各种清理
 * 前留的底、写盘用的临时名，全拿会话 id 打头跟不同后缀：
 *     <id>.json.bak-emptysummary-<时间戳>
 *     <id>.json.bak-<reason>-<数字>
 *     <id>.1415-anti-pollution.bak.json
 *     .tmp-<id>.json-<数字>
 * 删会话时这些**原来一个都不跟着走**。实测主人这台机器上残留 51.9MB
 * （比全部正文 22.3MB 还多）。
 *
 * 造三种给 DOOMED、两种给 KEEP —— 两侧都要有，否则「全删光」也能全绿。
 */
const DERIV_DOOMED = [
  DOOMED + '.json.bak-emptysummary-2026-11-15T0517',
  DOOMED + '.json.bak-cleanhint',
  '.tmp-' + DOOMED + '.json-1794000000000',
];
const DERIV_KEEP = [
  KEEP + '.json.bak-emptysummary-2026-11-15T0517',
  KEEP + '.json.bak-delnote',
];
for (const n of DERIV_DOOMED.concat(DERIV_KEEP)) {
  fs.writeFileSync(path.join(SDIR, n), '{"probe":"走这条路的派生物"}', 'utf8');
}
/* 反例：**名字里含 id 但前缀不是 id** 的不许被搬走 ——
 * 判据必须是「id 打头 + 紧跟一个分隔符」，不能是 includes(id)，
 * 否则 id 是短串时会误伤别人的文件。 */
const DECOY = 'xx' + DOOMED + 'yy.json';
fs.writeFileSync(path.join(SDIR, DECOY), '{"probe":"看着像但不该动"}', 'utf8');

const statePath = (n) => path.join(TMP, '.state', n);
const writeState = (n, o) => fs.writeFileSync(statePath(n), JSON.stringify(o), 'utf8');
const readState = (n) => JSON.parse(fs.readFileSync(statePath(n), 'utf8'));

/* 注意：KEEP 的值刻意和 DOOMED 相反，用来验「没被误伤」时也能看出值有没有被改 */
writeState('fish-on.json', { schemaVersion: 2, on: { [DOOMED]: false, [KEEP]: true }, at: Date.now() });
writeState('whale-on.json', { schemaVersion: 2, on: { [DOOMED]: true, [KEEP]: false }, at: Date.now() });
writeState('session-overrides.json', { [DOOMED]: { level: 'high' }, [KEEP]: { level: 'low' } });

const PORT = await freePort();
const child = spawn(process.execPath, [path.join(ROOT, 'src', 'server.mjs')], {
  env: {
    ...process.env,
    MINI_AGENT_DATA: TMP,
    PORT: String(PORT),
    MINI_AGENT_NO_OPEN: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let boot = '';
child.stdout.on('data', (d) => { boot += String(d); });
child.stderr.on('data', (d) => { boot += String(d); });

let alive = true;
function shutdown() {
  if (!alive) return;
  alive = false;
  try { child.kill(); } catch {}
}
process.on('exit', shutdown);

const base = 'http://127.0.0.1:' + PORT;

console.log('\n── ⓪ 起隔离实例 ──');
console.log('  临时目录 ' + TMP);
console.log('  端口 ' + PORT + '（先探空闲再绑）');
let up = false;
for (let i = 0; i < 60; i += 1) {
  await sleep(400);
  try {
    const r = await fetch(base + '/api/sessions');
    if (r.ok) { up = true; break; }
  } catch {}
  if (child.exitCode !== null) break;
}
ok('⓪隔离实例起来了', up, up ? '' : '起不来，日志尾巴：' + boot.slice(-400));

if (!up) {
  shutdown();
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\n删会话端到端：服务没起来，先修启动');
  process.exitCode = 1;
} else {
  /* ── ① 真发删除请求 ── */
  console.log('\n── ① 走真实 HTTP 删一个会话 ──');
  let status = 0;
  let payload = null;
  try {
    const r = await fetch(base + '/api/sessions/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: DOOMED }),
    });
    status = r.status;
    payload = await r.json().catch(() => null);
  } catch (e) {
    ok('①删除请求发得出去', false, String(e?.message ?? e));
  }
  ok('①删除请求返回 200', status === 200,
    '实际 ' + status + ' ' + JSON.stringify(payload || {}).slice(0, 140));
  await sleep(600);

  /* ── ② 文件层 ── */
  console.log('\n── ② 文件层 ──');
  ok('②被删的会话文件没了', !fs.existsSync(path.join(SDIR, DOOMED + '.json')));
  ok('②旁边那个会话文件还在', fs.existsSync(path.join(SDIR, KEEP + '.json')),
    '误删旁边那个 = 主人丢数据');

  /* ── ②b 派生物（一个会话一堆文件）──
   *
   * 这一组判的是「会话删了，它那些 .bak-* / .tmp-* 也跟着走」。
   * 三条都要有：被删的全走了、旁边的一个没动、名字里含 id 但前缀不是 id 的也不动。
   * 注意判据是「**文件还在不在原地**」而不是「函数返回什么」——
   * 返回值说谎的教训已经吃过好几轮（第 6 条）。 */
  console.log('\n── ②b 派生物：一个会话一堆文件，删会话要一起走 ──');
  {
    const trashDir = path.join(SDIR, '.trash');
    const trashNames = fs.existsSync(trashDir) ? fs.readdirSync(trashDir) : [];
    const stillThere = DERIV_DOOMED.filter((n) => fs.existsSync(path.join(SDIR, n)));
    ok('②b 被删会话的派生物全离开原地了', stillThere.length === 0,
      stillThere.length ? '还留着：' + stillThere.join(' ｜ ') : DERIV_DOOMED.length + ' 个都走了');
    /* 软删的语义是「搬进 .trash」而不是「凭空消失」—— 这两件事的差别是
     * 主人还能不能恢复。只断言「原地没了」会把「直接 rm」也判成通过。 */
    const moved = DERIV_DOOMED.filter((n) => trashNames.some((t) => t.startsWith(n)));
    ok('②b 派生物是**搬进 .trash**（软删，还能恢复），不是直接删掉',
      moved.length === DERIV_DOOMED.length,
      moved.length + '/' + DERIV_DOOMED.length + ' 在 .trash 里找到');

    const keepStill = DERIV_KEEP.filter((n) => fs.existsSync(path.join(SDIR, n)));
    ok('②b ★ 旁边那个会话的派生物一个没动',
      keepStill.length === DERIV_KEEP.length,
      keepStill.length === DERIV_KEEP.length ? '' : '只剩 ' + keepStill.length + '/' + DERIV_KEEP.length);
    /* 反例：`xx<id>yy.json` 里含 id，但**不是**「id 打头 + 分隔符」。
     * 这条守住「判据不许写成 includes(id)」—— 写成 includes 的话，
     * 短 id 会误伤 id 里恰好含这个片段的**别的**会话。 */
    ok('②b ★ 名字里含 id 但不是 id 打头的不许动（判据不许写成 includes）',
      fs.existsSync(path.join(SDIR, DECOY)));
  }

  /* ── ③ 三张 per-session 表 ── */
  console.log('\n── ③ 三张 per-session 表（该清的清、该留的留） ──');
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  {
    const on = readState('fish-on.json').on || {};
    ok('③fish-on：被删那格清了', !has(on, DOOMED),
      has(on, DOOMED) ? '残留 → id 复用时她会莫名被静音' : '');
    ok('③fish-on：旁边那格还在且值没变', has(on, KEEP) && on[KEEP] === true,
      has(on, KEEP) ? '值 ' + JSON.stringify(on[KEEP]) + '（应为 true）' : '整格没了');
  }
  {
    const on = readState('whale-on.json').on || {};
    ok('③whale-on：被删那格清了', !has(on, DOOMED),
      has(on, DOOMED) ? '残留 → 没被邀请的小鲸会自己冒出来' : '');
    ok('③whale-on：旁边那格还在且值没变', has(on, KEEP) && on[KEEP] === false,
      has(on, KEEP) ? '值 ' + JSON.stringify(on[KEEP]) + '（应为 false）' : '整格没了');
  }
  {
    const ov = readState('session-overrides.json') || {};
    ok('③override：被删那格清了', !has(ov, DOOMED),
      has(ov, DOOMED) ? '残留 → 新会话顶着别人的模型/思考强度' : '');
    ok('③override：旁边那格还在且值没变', has(ov, KEEP) && ov[KEEP] && ov[KEEP].level === 'low',
      has(ov, KEEP) ? '值 ' + JSON.stringify(ov[KEEP]) + '（应为 level low）' : '整格没了');
  }

  /* ── ④ 批量删除走的是同一份清单 ── */
  console.log('\n── ④ 批量删除（当年漏人设的那个入口） ──');
  const B1 = 'e2eBatchA1';
  const B2 = 'e2eBatchB1';
  seedSession(B1, '【测试会话】批量一');
  seedSession(B2, '【测试会话】批量二');
  {
    const cur = readState('fish-on.json');
    cur.on[B1] = false;
    cur.on[B2] = false;
    writeState('fish-on.json', cur);
  }
  let bStatus = 0;
  try {
    const r = await fetch(base + '/api/sessions/delete-many', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: [B1, B2] }),
    });
    bStatus = r.status;
    await r.json().catch(() => null);
  } catch {}
  await sleep(600);
  ok('④批量删除返回 200', bStatus === 200, '实际 ' + bStatus);
  {
    const on = readState('fish-on.json').on || {};
    const left = [B1, B2].filter((k) => has(on, k));
    ok('④批量删的两个格都清了', left.length === 0, left.length ? '残留：' + left.join(',') : '');
    ok('④批量删没误伤旁边那个', has(on, KEEP) && on[KEEP] === true,
      '当前剩的键：' + JSON.stringify(Object.keys(on)));
  }
  ok('④批量删的会话文件也没了',
    !fs.existsSync(path.join(SDIR, B1 + '.json')) && !fs.existsSync(path.join(SDIR, B2 + '.json')));

  /* ── ⑤ 隔离复核 ── */
  console.log('\n── ⑤ 主人真实数据目录一个字节都没动 ──');
  for (const f of REAL_FILES) {
    const after = fingerprint(path.join(REAL_STATE, f));
    const same = realBefore[f] === after;
    ok('⑤真实 ' + f + ' 指纹没变', same, same ? 'sha256 一致' : '被改了！隔离失效');
  }

  shutdown();
}

/* 收尾：等进程真的退，再删目录 */
await sleep(1000);
if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch {} }
await sleep(300);
fs.rmSync(TMP, { recursive: true, force: true });
if (fs.existsSync(TMP)) console.log('    · 临时目录没删掉（本机 rmSync 是丢回收站），不影响结论');

console.log('');
if (fail === 0) {
  console.log('删会话端到端：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('删会话端到端：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exitCode = 1;
}
