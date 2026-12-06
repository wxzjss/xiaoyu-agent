#!/usr/bin/env node
/**
 * check-sysnote-persist —— 「AI 能看到的系统提示」要能落盘，也要能像上下文一样被压缩
 *
 * 主人原话（2026-12-06）：
 *   「要求ai能看到的系统提示，系统提醒之类的内容要像上下文一样可以落盘，
 *    但也要像上下文一样可被压缩」
 *
 * 这条门禁守的不是「代码里有没有 _sysPersist 这个词」，而是三件真事：
 *   ① 写进会话文件里的 `_sysNote`，读回来还在（以前是写得进、读不回）；
 *   ② 它算「主人说的话」吗 —— 必须不算（不然预览/句数/空壳判断全跑偏）；
 *   ③ 压缩能把它折进摘要，而且标签不能挂成「[主人]」（挂了就冒充主人，2026-10-27 的老事故）。
 *
 * 【为什么每条都要验反例】
 * MEMORY 第 10 条：断言盯真危害不盯表面。所以这里除了「该留的留了」，
 * 还验「该丢的真丢了」（_sysDropped / ⚠ 告警 / 〔量线 老文案）——
 * 只验前一半的话，把判据写成恒真也能过。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { console.log('  ✓ ' + name); return true; }
  fail += 1;
  console.log('  ✗ ' + name + (extra ? '   ' + extra : ''));
  return false;
}

/* 【隔离】数据目录必须在 import 任何 src 模块之前设死 ——
 * config.dataDir 是模块加载那一刻定的（MEMORY 第 9a 条：设 env + 同进程 import 不算隔离，
 * 所以这里不 import 任何会落盘的模块，只做纯函数 + 源码静态判据）。 */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-sysnote-'));
process.env.MINI_AGENT_DATA = tmp;

console.log('[1] 读盘判据：_sysNote 要留下，冒充主人的东西要丢');
const core = fs.readFileSync(path.join(ROOT, 'src/sessions-core.mjs'), 'utf8');

// 1.1 关键：isDroppedUserMessage 里不许再有「_sysNote 一律丢」
/* 【别把判据挂在注释文案上】第一版写的是 /if \(...\) return true;\s*\/\/ 程序自己插的量线提醒/
 * —— 注入时新加的那行没有那句注释，于是**注入后照样绿**。守语义：只要出现
 * `_sysNote === true) return true` 就说明它又被当丢弃理由了，不管后面跟什么注释。 */
ok('isDroppedUserMessage 不再整条丢弃 _sysNote',
  !/m\._sysNote === true\)\s*return true;/.test(core));

// 1.2 但 _sysDropped 必须丢（一次性引子的退货通道）
ok('_sysDropped 的会被丢掉（一次性引子不沉淀）',
  /if \(m\._sysDropped === true\) return true;/.test(core));

// 1.3 ⚠ 告警 / 〔量线 老文案 仍然丢（真危害：冒充主人）
ok('⚠ 告警仍被丢', /ALERT_USER_RE\.test\(head\)\) return true;/.test(core));
ok('老文案〔量线/〔压缩 仍被丢', /\^\\s\*〔\(量线\|压缩\|程序自动插入\)/.test(core));

// 1.4 「算不算主人说的话」被拆成独立判据，且排除 _sysNote
ok('isOwnerSaid 存在且排除 _sysNote / context / summary',
  /function isOwnerSaid\(m\)[\s\S]{0,300}m\._sysNote === true\) return false;/.test(core));

// 1.5 预览和句数都改用它（否则列表里会蹦出「（程序提示：…）」）
ok('列表预览改用 isOwnerSaid', /if \(fromRaw && !isOwnerSaid\(m\)\) continue;/.test(core));
ok('句数改用 isOwnerSaid', /if \(!isOwnerSaid\(m\)\) \{ dropped\+\+; continue; \}/.test(core));

console.log('[2] 每轮重建：_sysNote 不能被当成「上轮留下的旧副本」踢掉');
const agent = fs.readFileSync(path.join(ROOT, 'src/agent.mjs'), 'utf8');
ok('withoutCtx 放行 _sysNote',
  /withoutCtx = rest\.filter\([\s\S]{0,400}m\._sysNote === true\)/.test(agent));

// 断流重试 / 截断续写这两条一次性指令要标 _sysDropped
ok('断流重试指令带 _sysDropped', /_dropRetryHint: true,[\s\S]{0,120}_sysDropped: true/.test(agent));

console.log('[3] 接回历史：_sysNote 要能进 history');
const server = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
/* 三处收尾循环 + commitWireBack 都改成了「context && 不是 _sysNote」才 continue。
 * 只验一处不够（MEMORY 第 13 条：注入要逐条拆），这里数够数。 */
const passThrough = (server.match(/m\.context && m\._sysNote !== true/g) || []).length;
ok('四处收尾/接回点都放行 _sysNote（实测 ' + passThrough + ' 处）', passThrough >= 4,
  '至少要有 4 处：commitWireBack + 递话轮 + 叫醒轮 + 续跑轮');

ok('一次性引子带 _sysDropped（续跑警告 / 开场提示）',
  (server.match(/_sysDropped: true,/g) || []).length >= 2);

console.log('[4] 压缩：能被折进来，但标签不能挂成「[主人]」');
const comp = fs.readFileSync(path.join(ROOT, 'src/compress.mjs'), 'utf8');
ok('renderForSummary 放行 _sysNote',
  /m\.context === true && !m\[SUMMARY_FLAG\] && m\._sysNote !== true\) continue;/.test(comp));
ok('_sysNote 有专属标签 [系统提示]',
  /const isSysNote = m\._sysNote === true;/.test(comp) && /\[系统提示\]/.test(comp));

console.log('[5] 真跑一遍：写盘 → 读回 → 判据');
/* 【为什么用子进程】sessions-core 的 config.dataDir 在 import 那一刻定死，
 * 同进程设 env 不算隔离（MEMORY 第 9a 条）。所以起子进程，env 在 spawn 时给死。 */
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
/* 【Windows 坑】ESM 动态 import 只认 file:// —— 直接把 'D:\\...' 写进源码会报
 * ERR_UNSUPPORTED_ESM_URL_SCHEME: Received protocol 'd:'。必须转成 URL。 */
const asUrl = (p) => pathToFileURL(p).href;
const probe = `
import { saveSession, loadSession } from ${JSON.stringify(asUrl(path.join(ROOT, 'src/sessions-core.mjs')))};
import { config } from ${JSON.stringify(asUrl(path.join(ROOT, 'src/config.mjs')))};
const sid = 'smoketest01';
/* 自证隔离：不是临时目录就直接退非零，绝不往真数据目录写（MEMORY 14a） */
if (!String(config.dataDir).includes('xy-sysnote-')) {
  console.error('ISOLATION-FAIL ' + config.dataDir); process.exit(3);
}
saveSession({
  id: sid,
  title: 'probe',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  messages: [
    { role: 'system', content: 'anchor' },
    { role: 'user', content: '主人真的说了一句', at: 1 },
    { role: 'user', content: '（程序提示：清单还剩 3 步）', context: true, _sysNote: true, at: 2 },
    { role: 'user', content: '（每轮开头的定调引子）', context: true, _turnStartHint: true, _sysDropped: true, at: 3 },
    { role: 'assistant', content: '好', at: 4 },
  ],
});
const back = loadSession(sid);
const msgs = back ? back.messages : [];
const hasNote = msgs.some((m) => m && m._sysNote === true);
const hasDropped = msgs.some((m) => m && m._sysDropped === true);
const hasOwner = msgs.some((m) => m && m.content === '主人真的说了一句');
console.log(JSON.stringify({ n: msgs.length, hasNote, hasDropped, hasOwner }));
process.exit(hasNote && !hasDropped && hasOwner ? 0 : 4);
`;
const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
  env: { ...process.env, MINI_AGENT_DATA: tmp, HOME: tmp, USERPROFILE: tmp },
  encoding: 'utf8',
  timeout: 60000,
  cwd: tmp,
});
const out = String(r.stdout || '').trim();
const last = out.split('\n').filter(Boolean).pop() || '';
let got = {};
try { got = JSON.parse(last); } catch {}
if (got.hasNote === undefined) {
  console.log('  ✗ 子进程没吐出结果（exit=' + r.status + '）');
  console.log((r.stdout || '') + (r.stderr || ''));
  fail += 1;
} else {
  ok('落盘的 _sysNote 读回来了', got.hasNote === true);
  ok('_sysDropped 的一次性引子没读回来', got.hasDropped === false);
  ok('主人真说的话没被动', got.hasOwner === true);
  ok('子进程自证隔离在临时目录', r.status === 0 || r.status === 4);
}

/* 【收尾】失败也要删 —— 不用 rmSync 了就走 makeTempDir 那套规矩，
 * 但这里是脚本级临时目录，显式删干净并复核（MEMORY 第 6 条：别信返回值）。 */
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
if (fs.existsSync(tmp)) {
  console.log('  ! 临时目录没删掉：' + tmp);
}

console.log('');
if (fail) { console.log('FAIL ' + fail + ' 条'); process.exit(1); }
console.log('全部通过：系统提示能落盘、能读回、能被压缩，且不冒充主人。');
