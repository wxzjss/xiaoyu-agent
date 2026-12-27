#!/usr/bin/env node
/**
 * check-worker-purpose.mjs — 【1.1.62 验证位次批·purpose/verify + 心跳真信号】
 *
 * purpose 三值全链：spawn_worker / spawn_workers 的 schema 有 purpose 且 description
 * 含三值字样 → 归一白名单（tools.mjs 内部 + dispatchWorker 内层）→
 * verify/research 时 allowWrite: false（三处接线）→ noteWorker purpose 格 →
 * dispatchWorker purpose 收转 → 续跑带回 purpose。
 *
 * 心跳三断言：team.mjs 不许再有 20s 无条件 `setInterval(() => beatWorker`；
 * subagent.mjs 有 __inflight 在飞跳；task-mode findStalledWorkers 有 inflight 豁免判据。
 *
 * 只读源码，秒级完成。跑法：node scripts/check-worker-purpose.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');

const toolsSrc = read('src/tools.mjs');
const teamSrc = read('src/team.mjs');
const subSrc = read('src/subagent.mjs');
const tmSrc = read('src/task-mode.mjs');

const toolsCode = stripComments(toolsSrc);
const teamCode = stripComments(teamSrc);
const subCode = stripComments(subSrc);
const tmCode = stripComments(tmSrc);

function toolBlock(src, toolName) {
  const key = "name: '" + toolName + "'";
  const at = src.indexOf(key);
  if (at < 0) return null;
  const next = src.indexOf("name: '", at + key.length);
  return src.slice(at, next < 0 ? src.length : next);
}

let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
}

/* ── purpose：两个派活工具的 schema ── */
const spawnOne = toolBlock(toolsCode, 'spawn_worker');
const spawnMany = toolBlock(toolsCode, 'spawn_workers');
ok('spawn_worker 的 schema 有 purpose 参数',
  !!spawnOne && /purpose:\s*\{\s*type:\s*'string'/.test(spawnOne));
ok('spawn_workers 每件活也能定 purpose',
  !!spawnMany && /purpose:\s*\{\s*type:\s*'string'/.test(spawnMany));
ok('spawn_worker 描述写明三值（research/implement/verify）',
  !!spawnOne && /research（只查不动手）/.test(spawnOne) && /implement（干活，默认）/.test(spawnOne) && /verify（独立验收，只读）/.test(spawnOne));
ok('spawn_workers 描述写明三值（research/implement/verify）',
  !!spawnMany && /research（只查不动手）/.test(spawnMany) && /implement（干活，默认）/.test(spawnMany) && /verify（独立验收，只读）/.test(spawnMany));

/* ── purpose：归一白名单 ── */
ok('spawn_worker 单件归一 purposeNorm 白名单',
  /const purposeNorm\s*=\s*\[\s*'research'\s*,\s*'verify'\s*\]\.includes\(String\(purpose \|\| 'implement'\)\)/.test(toolsCode));
ok('spawn_workers 逐件归一 purposeNorm 白名单',
  /String\(t\.purpose \|\| 'implement'\)/.test(toolsCode));
ok('dispatchWorker 内层 purposeNorm 白名单',
  /const purposeNorm\s*=\s*\[\s*'research'\s*,\s*'verify'\s*\]\.includes\(String\(purpose \|\| 'implement'\)\)/.test(teamCode));

/* ── purpose：verify/research → allowWrite false（三处接线） ── */
ok('dispatchWorker 内层 allowWrite 由 purposeNorm 决定（verify/research = 只读）',
  /allowWrite:\s*purposeNorm === 'implement'/.test(teamCode));
ok('spawn_worker 同步分支 allowWrite 由 purposeNorm 决定',
  /allowWrite:\s*purposeNorm !== 'implement' \? false : true/.test(toolsCode));
ok('spawn_workers one() 里 allowWrite 由 p.purpose 决定',
  /allowWrite:\s*p\.purpose !== 'implement' \? false : true/.test(toolsCode));

/* ── purpose：brief 语义（verify 验收口径 / research 只查不改） ── */
ok('verify 时 brief 追加验收段',
  /这次是验收/.test(toolsCode) && /你只读核查，别改任何东西/.test(toolsCode));
ok('research 时 brief 追加只查不改段',
  /这次只查不改/.test(toolsCode) && /把查到的证据交回来，别动手改/.test(toolsCode));

/* ── purpose：花名册格与透传 ── */
ok('noteWorker 的记录里有 purpose 字段',
  /purpose:\s*worker\.purpose !== undefined/.test(tmCode));
ok('purpose 没显式传时继承旧记录或默认 implement',
  /purpose:[\s\S]{0,200}?at >= 0 \? String\(list\[at\]\.purpose/.test(tmCode));
ok('listWorkers 带出 purpose',
  /purpose:\s*String\(w\.purpose \|\| 'implement'\)/.test(tmCode));
ok('dispatchWorker 签名收 purpose',
  /dispatchWorker\(\{[^}]*purpose[^}]*\}\)/.test(teamCode));
ok('tools.mjs 后台派发带 purpose 给 dispatchWorker',
  /dispatchWorker\(\{[^}]*purpose:\s*purposeNorm/.test(toolsCode) && /dispatchWorker\(\{[^}]*purpose:\s*p\.purpose/.test(toolsCode));

/* ── purpose：续跑带回 ── */
ok('续跑登记把 purpose 带回花名册',
  /noteWorker\(sid,\s*\{[\s\S]{0,900}?purpose:\s*String\(w\.purpose \|\| 'implement'\)/.test(teamCode));
ok('续跑派发把 purpose 传给 dispatchWorker',
  /dispatchWorker\(\{[^}]*purpose:\s*String\(w\.purpose \|\| 'implement'\)/.test(teamCode));

/* ── 心跳真信号 ── */
ok('team.mjs 不许再有 20s 无条件 setInterval(() => beatWorker',
  !/setInterval\(\(\) => \{\s*try \{\s*beatWorker\(/.test(teamCode) && !/const __hb = setInterval/.test(teamCode));
ok('subagent.mjs 有 __inflight 在飞跳',
  /__inflight:\s*true/.test(subCode));
ok('task-mode findStalledWorkers 有 inflight 豁免判据',
  /if \(w\.inflight\)[\s\S]{0,400}?inflightSince/.test(tmCode) && /if \(w\.waitingLock\) continue/.test(tmCode));
ok('三处 onBeat 转发统一带 __inflight（team + tools 两处同步分支）',
  (teamCode.match(/__inflight: p\.__inflight/g) || []).length >= 1
    && (toolsCode.match(/__inflight: b\.__inflight/g) || []).length >= 2);

console.log('\n ── purpose/verify + 心跳真信号：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + ' ──');
process.exit(fail ? 1 : 0);
