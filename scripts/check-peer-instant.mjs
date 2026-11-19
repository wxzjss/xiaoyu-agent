/**
 * 【2026-11-19 新增·递话必须是「即时」的】
 *
 * 主人问：「为什么信箱不是即时性的？为什么递话给其他会话，那个会话不能立即收到并被唤醒？」
 *
 * 实测（scripts/_probe-peer-instant.mjs）打出来的原话是
 * 「叫醒失败：send is not defined」—— 不是慢，是**根本没起来**。
 *
 * 当时一共有三个真 bug，这个检查逐个守住：
 *   ① startPeerTurn 用了没定义的 `send`（`{ send }` 立即求值 → ReferenceError →
 *      整轮当场死）→ 唤醒 100% 失败；
 *   ② 叫醒轮没开直播缓存 → 就算起来了，事件到不了 /api/chat/live，屏幕一声不响；
 *   ③ /api/peer/send 撞上「她正在跑」时只回一句「收尾时自然会看到」就撒手
 *      （工具 ask_peer 早就会即时插队，接口这条漏了）→ 长任务里一句话等十几分钟。
 *
 * 外加一条配套的：即时插进当前轮之后，要把**那一封**按 id 标成「已交给某一轮」
 * （claimMail），否则她收尾 takeMail 又投一遍 —— 同一句话读两遍。
 *
 * 用法：node scripts/check-peer-instant.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRV = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8').replace(/\r\n/g, '\n');
const PEER = fs.readFileSync(path.join(ROOT, 'src', 'peer.mjs'), 'utf8').replace(/\r\n/g, '\n');
const TOOLS = fs.readFileSync(path.join(ROOT, 'src', 'tools.mjs'), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const ok = (c, m, extra = '') => {
  if (c) { pass++; console.log('  OK   ' + m + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '  ' + extra : '')); }
};

console.log('递话即时性检查');

/** 剥注释：病史都写在注释里（「以前这里是 input.value = ...」），别把病历当病灶 */
function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}
/** 抠函数体（先跳完参数表的括号，再从函数体的 { 起配对大括号）。
 *  不能从 header 起数 { —— 参数里的解构 `{ allowWake = true, mailId = '' } = {}`
 *  会让深度提前归零，抠出来只剩一行签名（这个坑我先踩了一次）。 */
function grabFn(src, header) {
  const i = src.indexOf(header);
  if (i < 0) return '';
  const p = src.indexOf('(', i);
  if (p < 0) return '';
  let pd = 0, bodyStart = -1;
  for (let k = p; k < src.length; k++) {
    if (src[k] === '(') pd++;
    else if (src[k] === ')') { pd--; if (pd === 0) { bodyStart = src.indexOf('{', k); break; } }
  }
  if (bodyStart < 0) return '';
  let depth = 0;
  for (let k = bodyStart; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}

/* ── ① 唤醒轮自己必须有 send ───────────────────────────── */
const peerTurnRaw = grabFn(SRV, 'async function startPeerTurn(');
const peerTurn = stripComments(peerTurnRaw);
ok(Boolean(peerTurnRaw), '找得到 startPeerTurn（叫醒别的会话那一轮）');
ok(/const\s+send\s*=\s*\(/.test(peerTurn), '① 这一轮自己定义了 send（以前没有 → ReferenceError，唤醒 100% 失败）');
ok(/const\s+live\s*=\s*openLiveForQueuedTurn\(\s*sessionId\s*\)/.test(peerTurn), '② 这一轮开了直播缓存（不然事件到不了 /api/chat/live）');
ok(/appendLiveCache\(\s*live/.test(peerTurn), '② send 真的往直播缓存里写');
ok(/live\.done\s*=\s*true/.test(peerTurn), '② 收尾时把直播标成结束（不然前端一直转圈）');

/* 定义必须在「用」之前 —— 顺序写反了照样是 TDZ/undefined */
{
  const iDef = peerTurn.indexOf('const send =');
  const iUse = peerTurn.indexOf('askApproval: makeAskApproval(');
  ok(iDef >= 0 && iUse > iDef, '① send 定义在 makeAskApproval({ send, … }) 之前', `def@${iDef} use@${iUse}`);
}

/* ── ② 即时插队：deliverMailNow + /api/peer/send busy 档 ── */
const deliver = stripComments(grabFn(SRV, 'async function deliverMailNow('));
ok(/\{?\s*allowWake\s*=\s*true\s*,\s*mailId\s*=/.test(deliver) || /mailId\s*=\s*''/.test(deliver),
  'deliverMailNow 收得下「这一封的 id」');
ok(/claimMail\(\s*to\s*,\s*mailId\s*\)/.test(deliver), '插进当前轮的同时把那一封标成已交付（不然读两遍）');
ok(/if\s*\(!allowWake\)/.test(deliver), '允许「只送不叫」（起一轮要花钱，不能偷偷起）');

const sendRoute = (() => {
  const i = SRV.indexOf("url.pathname === '/api/peer/send'");
  return i < 0 ? '' : stripComments(SRV.slice(i, i + 6000));
})();
ok(Boolean(sendRoute), '找得到 /api/peer/send');
ok(/runningTurns\.get\(\s*to\s*\)/.test(sendRoute), '接口会先看她是不是正在跑');
ok(/busyAlive[\s\S]{0,400}?deliverMailNow\(\s*to\s*,[\s\S]{0,120}?mailId\s*:\s*r\.id/.test(sendRoute),
  '③ 她在跑的时候**即时插进当前轮**，不是撒手让她收尾才看见');

/* ── ③ 工具那条路也带 id ───────────────────────── */
ok(/deliver\(\s*String\(\s*to\s*\)\s*,[\s\S]{0,80}?mailId\s*:\s*r\.id/.test(stripComments(TOOLS)),
  'ask_peer 递话也带上信 id（不然工具那条路照样读两遍）');

/* ── ④ claimMail 本体语义（真跑一遍，不靠读代码） ───── */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-peer-instant-'));
process.env.MINI_AGENT_DATA = tmp;
delete process.env.XIAOYU_DATA_DIR;

const peer = await import(pathToFileURL(path.join(ROOT, 'src', 'peer.mjs')).href);
ok(typeof peer.claimMail === 'function', 'peer.mjs 导出了 claimMail');
ok(/import\s*\{[^}]*\bclaimMail\b[^}]*\}\s*from\s*'\.\/peer\.mjs'/.test(SRV), 'server.mjs 真的把它 import 进来了');

const A = 'checkpeersrc1', B = 'checkpeerdst1';
const m1 = peer.postMail({ from: A, to: B, text: '第一封' });
const m2 = peer.postMail({ from: A, to: B, text: '第二封' });
ok(m1.ok && m2.ok, '能往信箱里塞信', `id=${m1.id},${m2.id}`);

peer.claimMail(B, m1.id);
const taken = peer.takeMail(B);
ok(taken.length === 1 && taken[0].id === m2.id,
  '④ 已即时插进去的那一封**不会**在收尾时再投一遍（只取到另一封）',
  `取到 ${taken.length} 封：${taken.map((x) => x.text).join('/')}`);

ok(peer.claimMail('', 'x') === false && peer.claimMail(B, '') === false, 'claimMail 对空参数不认（不往脏 key 里塞）');

const acked = peer.ackSessionMail(B);
ok(acked === 2, '签收把认领过的两封都从信箱里清掉（文件不留渣）', `清掉 ${acked} 封`);
ok(peer.peekMail(B).length === 0, '信箱空了');

const rel = peer.releaseClaimedMail(B);
ok(rel === 0, '释放之后没有残留占用（不然会永久卡住重投）', `放回 ${rel} 条`);

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log('\n递话即时性检查：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
