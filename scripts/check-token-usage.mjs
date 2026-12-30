#!/usr/bin/env node
/**
 * check-token-usage.mjs — 【界面显示的 token 数必须是真的】
 *
 * 【2026-11-18 主人问「tokens 消耗显示真的是对的吗」】
 *
 * 查清的事实（这份守卫把它们钉住，防止以后被人改回去）：
 *   ① token 数来自网关每次返回的 usage，sumUsage 逐次累加 —— 一轮调十几次模型
 *      就累加十几次，这是真实流量；只有接口没回用量时才本地按字数估。
 *   ② 缓存命中字段（DeepSeek: prompt_cache_hit_tokens / OpenAI: cached_tokens）
 *      必须贯通到 _usage，否则前端会误判「网关没报」→ 按 98% 估钱 → 钱虚高。
 *   ③ calls 字段：server 两处读 usage.last_calls，可 sumUsage 从没写过它 →
 *      永远是 0（2026-11-18 修：每累加一次 +1）。
 *   ④ 「上下文多大」= 最后一次请求的 prompt_tokens（lastUsage），
 *      不是累加值 —— 两个口径不能混，否则看起来像算错。
 *   ⑤ 生图模型把 base64 当正文吐出来的那轮，completion 会虚高到 96 万
 *      —— 根因是乱码（见 check-inline-image.mjs），token 显示本身没算错。
 *      这里钉住「乱码已修 → 不再有这种脏 usage 写进历史」的接线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('token 显示口径');
const ROOT = path.resolve(import.meta.dirname, '..');
const agent = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
const server = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

/* ── ① sumUsage 真累加三个数，不重写、不封顶 ── */
{
  const src = agent.slice(agent.indexOf('function sumUsage'), agent.indexOf('function sumUsage') + 1600);
  for (const k of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
    t.ok('sumUsage 累加 ' + k, new RegExp('next\\.' + k + '\\s*\\+\\s*\\(u\\.' + k).test(src));
  }
  t.ok('网关没回的字段当 0，不凭空造数', /u\.[a-z_]+\s*\?\?\s*0/.test(src));
}

/* ── ② 缓存字段贯通（两家网关的字段名都认） ── */
{
  const src = agent.slice(agent.indexOf('function sumUsage'), agent.indexOf('function sumUsage') + 1600);
  t.ok('认 DeepSeek 的 prompt_cache_hit_tokens', /u\.prompt_cache_hit_tokens/.test(src));
  t.ok('认 OpenAI 的 prompt_tokens_details.cached_tokens', /det\.cached_tokens/.test(src));
  const srv = server.slice(server.indexOf('userMsgRef._usage'), server.indexOf('userMsgRef._usage') + 1800);
  t.ok('server 把缓存字段写进 _usage（前端才不会走 98% 估）',
    /prompt_cache_hit_tokens:/.test(srv) && /prompt_cache_miss_tokens:/.test(srv));
}

/* ── ③ calls 不再恒为 0 ── */
{
  const src = agent.slice(agent.indexOf('function sumUsage'), agent.indexOf('function sumUsage') + 1800);
  t.ok('sumUsage 每累加一次记一次调用（last_calls +1）', /last_calls:\s*Number\(next\.last_calls\s*\?\?\s*0\)\s*\+\s*1/.test(src));
  t.ok('server 主路把 calls 存进 _usage', /calls:\s*Number\(usage\.last_calls/.test(server));
}

/* ── ④ 上下文口径：最后一次请求，不是累加值 ── */
{
  const srv = server.slice(server.indexOf('userMsgRef._usage'), server.indexOf('userMsgRef._usage') + 1800);
  t.ok('context_tokens 取 lastUsage.prompt_tokens（不是 usage 累加值）',
    /context_tokens:\s*Number\(lastUsage\?\.prompt_tokens/.test(srv));
  t.ok('前端把 context 只放悬停提示、不占正文（主人钦定口径）',
    /appendCtxUsagePct/.test(html));
}

/* ── ⑤ 乱码不再写进历史 → 不会再有 96 万 completion 的假 usage ── */
{
  t.ok('落盘前剥内联图这道闸在（乱码不再进历史）',
    /extractInlineImages/.test(server) && /commitWireBack[\s\S]{0,4000}extractInlineImages/.test(server));
}

/* ── ⑥ 估算只在「接口真没回」时兜底，不覆盖真数 ──
 * 【#807 改口径·主人令删用量行】原来估算（_estimated 构造）在 appendTurnUsage 里，
 * 那函数已整体删成 no-op 桩（消息下方不再画「↑输入·↓输出·tokens」行）。估算标记的
 * 保留意义变成：会话总账 sessionUsageTotal 读 currentTurns[].usage 时仍按 _estimated
 * 分行提示「估算」——所以 _estimated:true 必须还在（html 里 sessionUsageTotal/paintUsageBox
 * 那段在用），但「在 appendTurnUsage 里构造」这条随删行一并作废，改钉桩体。 */
{
  t.ok('前端有 _estimated 标记区分估算/真数（会话总账仍读它）', /_estimated/.test(html));
  const _at = html.indexOf('function appendTurnUsage');
  const stub = html.slice(_at, html.indexOf('\n', _at));
  t.ok('#807 appendTurnUsage 已成 no-op 桩、不再构造用量行',
    /function appendTurnUsage\([^)]*\)\s*\{\s*return;?\s*\}/.test(stub));
  t.ok('#807 appendTurnUsage 函数体内不再有画行文案（↑输入/↓输出/tokens）',
    !/'↑'/.test(stub) && !/'↓'/.test(stub) && !/tokens/.test(stub));
}

t.done();
