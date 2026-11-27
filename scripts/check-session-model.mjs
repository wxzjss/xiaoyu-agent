import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P2-7】会话记 model —— 门禁
 *
 * 这件小事（每条约 assistant 加一个 `model` 字段）解决的是：
 * 主人问「这几轮怎么突然变笨/变贵了」时，**历史里能直接看出当时用的哪个模型**。
 * 以前只能靠时间点去猜，会话里切过模型、或者模型被禁用悄悄回落过，一个字都看不出来。
 *
 * 5 条：
 *   1 两条 assistant 落盘路径都带 model（有工具调用的 / 没工具调用的）
 *   2 model 取值来自 modelNameForSession（不是硬编码）
 *   3 老会话缺这个字段时读盘不炸（向后兼容）
 *   4 model 不会被误当成发给上游的字段
 *   5 端到端真跑一轮，历史里那条 assistant 带 model
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-sessmodel-'));
process.env.MINI_AGENT_DATA = DIR;

const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');

/* ── 1. 两条落盘路径都带 model ─────────────────────────────── */
{
  /**
   * 【这条断言第一版会怎么红，先写下来】
   *
   * agent.mjs 里 assistant 消息有两条主要的落盘路径：
   *   · `assistantMsg`（带工具调用的那条，`messages.push(assistantMsg)`）
   *   · 无工具收尾那条裸 push（`role:'assistant', content: ..., _at: ...`）
   *
   * 只补一处，另一条路径就不带 model —— 而这恰恰是最容易漏的：
   * 主人日常问「嗯？」这种一句话，走的就是第二条。
   */
  const declAt = agentSrc.indexOf('const assistantMsg = {');
  ok('找得到 assistantMsg 声明（前置）', declAt > 0);
  if (declAt > 0) {
    const head = agentSrc.slice(declAt, declAt + 1400);
    ok('带工具调用的那条带 model 字段', /model:\s*turnModel/.test(head),
      (head.match(/model:\s*[^,\n]*/) || ['没找到'])[0]);
  }
  /* 无工具收尾那条：找 `_at: Date.now()` 后面跟 model 的那个 push */
  const plainPush = agentSrc.match(/messages\.push\(\{\s*role:\s*'assistant'[^}]*_at:\s*Date\.now\(\)[^}]*\}\)/g) || [];
  ok('找得到无工具收尾那条 push（前置）', plainPush.length >= 1, '找到 ' + plainPush.length + ' 处');
  const withModel = plainPush.filter((s) => /model:\s*turnModel/.test(s));
  ok('无工具收尾那条也带 model（最容易漏的一条）', withModel.length >= 1,
    plainPush.map((s) => s.slice(0, 70).replace(/\n/g, ' ')).join(' | '));
}

/* ── 2. model 取值来自 modelNameForSession，不是硬编码 ─────── */
{
  ok('turnModel 从 modelNameForSession 取', /const\s+turnModel\s*=\s*modelNameForSession\(/.test(agentSrc));
  /* 反面：不许出现 `model: 'deepseek...'` 这种硬编码 */
  const hardcoded = agentSrc.match(/model:\s*'(deepseek|gpt|claude|glm)[^']*'/g) || [];
  ok('没有把 model 名字硬编码进 assistant 消息', hardcoded.length === 0,
    hardcoded.join(' | '));
}

/* ── 3. 老会话缺 model 时读盘不炸 ─────────────────────────── */
{
  const core = await import(pathToFileURL(path.join(ROOT, 'src', 'sessions-core.mjs')).href);
  ok('sessions-core 能加载', !!core);
  /* shapeSession 是内部的，没有导出 —— 用 readSession 走一圈真读盘 */
  const fsx = await import('node:fs');
  const sessDir = path.join(DIR, 'sessions');
  fsx.mkdirSync(sessDir, { recursive: true });
  /* 造一个老格式会话（assistant 里**没有** model 字段） */
  const oldSession = {
    id: 'legacy', title: '老会话',
    messages: [
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '在呢', at: 1700000000000 },
    ],
  };
  const f = path.join(sessDir, 'legacy.json');
  fsx.writeFileSync(f, JSON.stringify(oldSession), 'utf8');

  let threw = null;
  let got = null;
  try { got = core.readSession ? core.readSession('legacy') : null; } catch (e) { threw = e; }
  ok('老会话（缺 model）读盘不抛', threw === null, threw ? String(threw.message) : '');
  if (got) {
    const asst = (got.messages || []).find((m) => m && m.role === 'assistant');
    ok('老会话的 assistant 仍读得回来（没被删）', !!asst, asst ? 'content=' + String(asst.content).slice(0, 10) : '没找到');
    ok('老会话的 model 就是缺的（不凭空补一个值）', asst && asst.model === undefined,
      asst ? 'model=' + JSON.stringify(asst.model) : '');
  }
}

/* ── 4. model 不会发给上游 ────────────────────────────────── */
{
  const llmSrc = fs.readFileSync(path.join(ROOT, 'src', 'llm.mjs'), 'utf8');
  /**
   * 【为什么这条重要】`model` 是我们**自己落的账**，不是 OpenAI 协议字段。
   * `wireMessage` 用 `WIRE_KEYS` 白名单挑字段发给上游，白名单里没有 `model`
   * 就是安全的。哪天有人往白名单里加 `model`，整条历史会把每条消息都带上
   * 「上一轮用的那个模型名」发给网关 → 严格网关直接 400。
   */
  const wireKeys = llmSrc.match(/const\s+WIRE_KEYS\s*=\s*\[[^\]]*\]/);
  ok('找得到 WIRE_KEYS 白名单（前置）', !!wireKeys, wireKeys ? wireKeys[0].slice(0, 120) : '没找到');
  if (wireKeys) {
    ok('WIRE_KEYS 里没有 model（model 只落盘、不发上游）', !/'model'/.test(wireKeys[0]),
      wireKeys[0].replace(/\s+/g, ' ').slice(0, 140));
  }
  /* wireMessage 也不许把 model 带出去 */
  const wmAt = llmSrc.indexOf('export function wireMessage');
  if (wmAt > 0) {
    const seg = llmSrc.slice(wmAt, wmAt + 1200);
    ok('wireMessage 没有把 model 拼进 payload', !/\bmodel\b/.test(seg.replace(/\/[\s\S]*?\*\//g, '')),
      '段长=' + seg.length);
  }
}

/* ── 5. 端到端：真跑一轮，历史里带 model ──────────────────── */
{
  const { runAgent } = await import(pathToFileURL(path.join(ROOT, 'src', 'agent.mjs')).href);
  const messages = [{ role: 'user', content: '说一句话就行' }];
  try {
    await runAgent({ messages, sessionId: 'e2e-model', refreshSystem: true, onEvent: () => {} });
  } catch (e) {
    /* 没配 key 之类也算跑到收尾了（抛之前已经 push 过 assistant 的就不算失败） */
  }
  const asst = messages.find((m) => m && m.role === 'assistant');
  ok('端到端跑完，历史里有 assistant', !!asst, asst ? 'content=' + String(asst.content).slice(0, 12) : '没有');
  if (asst) {
    ok('那条 assistant 带 model 字段', typeof asst.model === 'string',
      'model=' + JSON.stringify(asst.model));
    ok('model 不是空串（真的取到了，不是占位）', String(asst.model || '').length > 0,
      JSON.stringify(asst.model));
  }
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('会话记 model：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('会话记 model：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}