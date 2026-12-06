/**
 * 量一下「工具 schema」到底吃掉多少上下文。
 *
 * 【为什么要有这个脚本】
 * 2026-11-24 做 Pi 对标时发现：小鱼有 90 个工具，全量 schema 38836 字符。
 * 这是个**每次请求都付一次**的固定开销，可它从来没被量过 —— 所有关于
 * 「工具是不是太多了」的讨论都停留在感觉层面。
 *
 * 用法：node scripts/schema-size.mjs
 *
 * 输出三个数：
 *   · 全量      —— toolSchemas（90 个工具的完整定义）
 *   · 当前启用  —— 功能面板里开着的（每个会话可以不一样，这里用空会话）
 *   · 实际发送  —— toolSchemasForRequest（长尾工具已存根化）
 *
 * ⚠️ token 是**粗估**，不是真分词：
 *    CJK 字符按 1 字 1 token，ASCII 按 3.5~4 字符 1 token。
 *    量级可信（万级），个位不可信。要看准确值得上真 tokenizer。
 *
 * ⚠️ 这个脚本只读、只打印、不写任何文件，不会碰 .state。
 */
import { toolSchemas, enabledToolSchemas, toolSchemasForRequest } from '../src/tools.mjs';

const json = (x) => JSON.stringify(x);

/** 粗估 token：CJK 1 字≈1 token，ASCII 3.5 字≈1 token */
function roughTokens(s) {
  let cjk = 0;
  let ascii = 0;
  for (const ch of s) {
    if (ch.charCodeAt(0) > 255) cjk += 1;
    else ascii += 1;
  }
  return Math.round(cjk + ascii / 3.5);
}

const full = json(toolSchemas);
const enabled = json(enabledToolSchemas(''));
const sent = json(toolSchemasForRequest(''));

const rows = [
  ['全量（toolSchemas）', toolSchemas.length, full],
  ['当前启用（空会话）', enabledToolSchemas('').length, enabled],
  ['实际发送（含存根化）', toolSchemasForRequest('').length, sent],
];

console.log('工具 schema 开销');
console.log('-'.repeat(58));
for (const [label, count, text] of rows) {
  const tk = roughTokens(text);
  console.log(
    label.padEnd(22, ' '),
    String(count).padStart(3, ' '), '个工具  ',
    String(text.length).padStart(6, ' '), '字符  ≈',
    String(tk).padStart(6, ' '), 'token',
  );
}
console.log('-'.repeat(58));
const saved = full.length - sent.length;
console.log('存根化省下：' + saved + ' 字符 ≈ ' + Math.round(saved / 3.5) + ' token（按 ASCII 估）');
console.log('');
console.log('提醒：这段是**每轮请求的固定前缀**，DeepSeek 上下文缓存按前缀命中计价。');
console.log('      它有没有真的命中，得看 usage.prompt_cache_hit_tokens —— 见 .state/harness-metrics.jsonl');
