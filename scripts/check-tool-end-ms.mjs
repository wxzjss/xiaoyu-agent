#!/usr/bin/env node
/**
 * check-tool-end-ms.mjs — 【工具耗时：从 agent 算出来 → 屏幕上看得见，一路不许断】
 *
 * 背景（2026-11-27 严检 P1）：
 *   agent.mjs:2800 明明算好了 `ms: _durMs` 一起发出来，
 *   server.mjs 转发 tool_end 时只挑了 id/name/ok/output/images —— **ms 就丢在这一行**。
 *   前端 items.js:709 早就写好了 `ms: Number(it.ms) || 0`，等的就是这个字段。
 *
 *   症状：实时看着工具卡跑完，**永远不显示耗时**；刷新页面反而有了
 *   （因为历史那条走的是 items.js:495，从 t.ms 读，而 _durMs 是落在 role:'tool' 消息上的）。
 *   这种「刷新才正常」的 bug 最容易骗过自己：看着看着就以为没问题了。
 *
 * 链路上四个必须同时成立的环节，缺一环就全断：
 *   ① agent 算出耗时并发出   → onEvent 的 tool_end 带 ms
 *   ② server 转发时带上 ms    → send 的 tool_end 带 ms
 *   ③ 耗时落进会话消息        → role:'tool' 那条挂 _durMs
 *   ④ 历史重画时挂回卡片      → toolDurs → turn.tools[].ms
 *
 * 跑法：node scripts/check-tool-end-ms.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('工具耗时 / 一路不许断');

const agent = fs.readFileSync(path.join(ROOT, 'src/agent.mjs'), 'utf8');
const server = fs.readFileSync(path.join(ROOT, 'src/server.mjs'), 'utf8');
const items = fs.readFileSync(path.join(ROOT, 'src-ui/items.js'), 'utf8');
const card = fs.readFileSync(path.join(ROOT, 'src-ui/ToolCard.jsx'), 'utf8');

/* ── ① agent 发出时带 ms ── */
{
  /* 找所有 onEvent 发 tool_end 的地方，成功的那个必须带 ms */
  const hits = [...agent.matchAll(/onEvent\(\{\s*type:\s*'tool_end'[^)]*\}\)/g)].map((m) => m[0]);
  const withMs = hits.filter((h) => /\bms\s*:/.test(h));
  t.ok('①agent 发 tool_end 时带 ms', withMs.length >= 1,
    '共 ' + hits.length + ' 处 tool_end，其中 ' + withMs.length + ' 处带 ms');
  t.ok('①耗时是按真实起止算的（不是写死 0）', /_durMs|Date\.now\(\)\s*-\s*_t0|performance\.now/.test(agent),
    /_durMs/.test(agent) ? '有 _durMs' : '找不到耗时算法');
}

/* ── ② server 转发时带上 ms（这条就是本次修的） ── */
{
  /* 抓 server 里转发 tool_end 的那一行 */
  const m = server.match(/send\(\{\s*type:\s*'tool_end'[^}]*\}\)/);
  t.ok('②server 转发 tool_end 时带 ms', !!m && /\bms\s*:/.test(m[0]),
    m ? (/\bms\s*:/.test(m[0]) ? '' : '转发那一行没有 ms —— 耗时断在这') : '找不到转发处');
}

/* ── ③ 耗时落进会话消息 ── */
{
  t.ok('③耗时写进 role:tool 消息（_durMs）', /_durMs/.test(agent),
    /_durMs/.test(agent) ? '' : '会话里没存耗时，刷新后必然没有');
}

/* ── ④ 历史重画时挂回卡片 ── */
{
  const hasDurs = /toolDurs/.test(server);
  const hasMs = /const ms = Number\(\(toolDurs/.test(server) || /toolDurs[^\n]*get\(id\)/.test(server);
  t.ok('④历史重画时把耗时挂回 turn.tools[].ms', hasDurs && hasMs,
    hasDurs ? (hasMs ? '' : '建了表却没挂到 ms 上') : '没有 toolDurs 索引');
  t.ok('④前端 items.js 透传 ms 到卡片', /ms:\s*Number\(it\.ms\)\s*\|\|\s*0/.test(items),
    /ms:\s*Number\(it\.ms\)/.test(items) ? '' : '前端没接住 ms');
  t.ok('④工具卡真的把耗时画出来', /fmtDur|statusText\([^)]*ms/.test(card),
    /fmtDur/.test(card) ? '' : '卡片不画耗时');
}

t.done();
