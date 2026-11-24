#!/usr/bin/env node
/**
 * check-worker-persona.mjs — 【子 Agent 的人设由创建它的智能体在派活时写】
 *
 * 主人 2026-11-24 原话：
 *   「子 Agent 创建时的人设，是由创建它的智能体写的」
 *
 * 以前做不到：worker 的人设走 `whalePersonaOverride()` —— **全局共用一份**。
 * 派五个出去五个脑子里装同一套，想让 A 当审稿人、B 当测试员只能靠 task 里
 * 那句话暗示，而人设段（「你是小鱼的姑娘」「话少没关系」）会把它盖过去。
 *
 * 现在这条链是：spawn_worker.persona → 花名册 → dispatchWorker → runSubagent → 提示词。
 * 这一条**任何一环断了，人设都会静默掉回全局那份** —— 没有报错、没有日志、
 * 界面上一切正常，只有主人发现「这只怎么跟上一只一个脾气」。
 * 所以必须钉住整条链，不能只钉一头。
 *
 * 验六件事：
 *   ① 两个派活工具（spawn_worker / spawn_workers）的 schema 里都有 persona
 *   ② tools.mjs 真把 persona 传给了 noteWorker 和 dispatchWorker（不是只写进 schema）
 *   ③ 花名册（task-mode.mjs noteWorker）真的存这一格，且**没显式传时继承旧值**
 *      —— 改状态（running→done）不许把人设抹了
 *   ④ dispatchWorker 收 persona 并转给 runSubagent
 *   ⑤ runSubagent 签名收 persona，提示词里**优先用它**、没写才退回全局那份
 *   ⑥ 续跑路径带得回来（w.persona → dispatchWorker）
 *
 * 只读源码，秒级完成。跑法：node scripts/check-worker-persona.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('子Agent / 派活时写的人设');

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

/**
 * 把某个工具定义整段切出来。
 *
 * 【为什么按语义切、不按字符数跳】见计划书第 20 节：
 * `[\s\S]{0,N}` 等于在记「当时那版代码有多长」，注释一加就红。
 * 这里从 `name: 'xxx'` 切到下一个顶层 `name: '`，长度由文件自己决定。
 */
function toolBlock(src, toolName) {
  const key = "name: '" + toolName + "'";
  const at = src.indexOf(key);
  if (at < 0) return null;
  const next = src.indexOf("name: '", at + key.length);
  return src.slice(at, next < 0 ? src.length : next);
}

/* ── ① 两个派活工具的 schema 里都有 persona ── */
const spawnOne = toolBlock(toolsCode, 'spawn_worker');
const spawnMany = toolBlock(toolsCode, 'spawn_workers');
t.ok('切得到 spawn_worker 定义', !!spawnOne && spawnOne.length > 500, spawnOne ? spawnOne.length + ' 字符' : '切不到');
t.ok('切得到 spawn_workers 定义', !!spawnMany && spawnMany.length > 500, spawnMany ? spawnMany.length + ' 字符' : '切不到');

t.ok('spawn_worker 的 schema 有 persona 参数',
  !!spawnOne && /persona:\s*\{\s*type:\s*'string'/.test(spawnOne));
t.ok('spawn_workers 每件活也能各写各的人设',
  !!spawnMany && /persona:\s*\{\s*type:\s*'string'/.test(spawnMany));

/**
 * 描述得让模型知道「这是你写的、不是主人配的、只管这一只」——
 * 否则模型会以为要问主人，或者以为这是全局设置。
 */
t.ok('spawn_worker 的描述说清「你在派活这一刻给他写的人设」',
  !!spawnOne && /派活这一刻给他写的人设|你在派活这一刻/.test(spawnOne));
t.ok('spawn_worker 的描述说清「只作用于这一个 worker」',
  !!spawnOne && /只作用于这一个/.test(spawnOne));
t.ok('spawn_worker 的描述挡住「拿它写任务」',
  !!spawnOne && /别在这儿写任务|任务写 task 里/.test(spawnOne));

/* ── ② tools.mjs 真把 persona 传下去了 ── */
const personaVar = /const\s+personaText\s*=\s*String\(\s*persona\s*\|\|\s*''\s*\)/.test(toolsCode);
t.ok('spawn_worker 里把入参归一成 personaText', personaVar);

/* 单件：noteWorker 和 dispatchWorker 两处都要带 */
const noteOneCalls = toolsCode.match(/noteWorker\(sid,\s*\{[^}]*\}\)/g) || [];
t.ok('spawn_worker 调 noteWorker 时带上了 persona',
  noteOneCalls.some((c) => /persona:\s*personaText/.test(c)),
  noteOneCalls.length + ' 处 noteWorker 调用');

t.ok('spawn_worker 后台派发时把 persona 交给 dispatchWorker',
  /dispatchWorker\(\{[^}]*persona:\s*personaText/.test(toolsCode));

/* 同步分支：runSubagent 直接收 persona */
t.ok('spawn_worker 同步分支把 persona 交给 runSubagent',
  /runSubagent\(\{[\s\S]{0,400}?persona:\s*personaText/.test(toolsCode));

/* 批量：每件活自己的那份，不能共用 */
t.ok('spawn_workers 登记花名册时存每件自己的 persona',
  /persona:\s*String\(\s*t\.persona\s*\|\|\s*''\s*\)/.test(toolsCode));
t.ok('spawn_workers 批量派发时把每件的 persona 带下去',
  /dispatchWorker\(\{[^}]*persona:\s*p\.persona/.test(toolsCode));
t.ok('spawn_workers 同步分支给 runSubagent 传 p.persona',
  /runSubagent\(\{[\s\S]{0,400}?persona:\s*p\.persona/.test(toolsCode));

/* ── ③ 花名册存这一格，且没传时继承 ── */
t.ok('noteWorker 的记录里有 persona 字段', /persona:\s*worker\.persona\s*!==\s*undefined/.test(tmCode));
t.ok('persona 没显式传时继承旧记录（改状态不许抹掉）',
  /persona:[\s\S]{0,160}?at\s*>=\s*0\s*\?\s*String\(\s*list\[at\]\.persona/.test(tmCode));

/* ── ④ dispatchWorker 收下并转交 ── */
t.ok('dispatchWorker 签名收 persona', /dispatchWorker\(\{[^}]*persona[^}]*\}\)/.test(teamCode));
t.ok('dispatchWorker 把 persona 交给 runSubagent',
  /runSubagent\(\{[\s\S]{0,500}?persona:\s*String\(\s*persona\s*\|\|\s*''\s*\)/.test(teamCode));

/* ── ⑤ runSubagent 收下并在提示词里优先用它 ── */
t.ok('runSubagent 签名收 persona', /persona\s*=\s*''/.test(subCode));
t.ok('提示词里先判「有没有本人设」', /const\s+__ownPersona\s*=\s*String\(\s*persona\s*\|\|\s*''\s*\)\.trim\(\)/.test(subCode));
t.ok('本人设优先：__hasOwn 时用 __ownPersona', /__hasOwn\s*\?\s*'【你的人设】/.test(subCode));
t.ok('没写才退回全局那份（whalePersonaOverride）',
  /__hasOwn\s*\?\s*[^:]*:\s*whalePersonaOverride\(\)/.test(subCode));

/**
 * 【最要命的一条】本人设和全局人设不能同时进提示词。
 * 两段都在 = 模型读两套打架的自我描述，比没有还糟。
 */
t.ok('人设段是「二选一」的分支，不是两段都塞',
  /\.\.\.\(\s*__hasOwn\s*\|\|\s*whalePersonaOverride\(\)\s*\?/.test(subCode),
  '找不到 `...(__hasOwn || whalePersonaOverride() ?` 这个分叉');

/* ── ⑥ 续跑路径带得回来 ── */
t.ok('续跑登记时把旧记录的 persona 带回去',
  /noteWorker\(sid,\s*\{[\s\S]{0,600}?persona:\s*String\(\s*w\.persona\s*\|\|\s*''\s*\)/.test(teamCode));
t.ok('续跑派发时把 persona 传给 dispatchWorker',
  /dispatchWorker\(\{[^}]*persona:\s*String\(\s*w\.persona\s*\|\|\s*''\s*\)/.test(teamCode));

/**
 * ── ⑦ 底线没被绕过 ──
 *
 * 人设写得再横，也不许越过底线 / 安全词 / 本子。
 * 这一条不验「她会不会听话」（那是模型的活），只验**代码结构上底座还在**：
 * 人设段之后仍然无条件拼了底线块。
 */
t.ok('人设换了，底线块照样拼进提示词', /bottomLineText\(/.test(subCode));
t.ok('人设换了，安全词那一档照样拼', /safeWordNote\s*\?/.test(subCode));
t.ok('人设换了，本子照样拼', /memoryText\.trim\(\)/.test(subCode));

t.done();
process.exit(0);
