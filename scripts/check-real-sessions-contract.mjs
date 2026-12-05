#!/usr/bin/env node
/**
 * 【真实会话契约门禁】—— 2026-12-05，R-3 的落地形态
 *
 * 为什么要有它：`check-live-items-parity` 已经把三条不变式（增量==重放、前端忠实、F5 一致）用
 * **合成事件**钉住了，但合成夹具永远只覆盖「我们想得到的形状」。真实会话里有钉不住的形状：
 * 插话劈段（steerAt）、工具孤儿的轮次、空正文的 assistant、同一文件重复发送、几万字的工具输出……
 * 这些形状一旦被 buildMerged 吞掉，屏幕上就是「历史少了」。
 *
 * 所以这里直接拿**主人真实的会话文件**（只读）喂给 buildMerged，验三条字节级不变式：
 *   ① 不丢字：所有 item 的正文加起来，不少于 turns 里 assistant/user 正文的 95%（留插话劈段的余量）；
 *   ② 不重复：item key 不重复（重复 key = React 复用错行、内容错位）；
 *   ③ 不空壳：没有「有 assistant 条目但正文和思考都空」的行（空气泡 = 屏幕上一条空气）。
 *
 * 数据不在就**明确跳过**（别人的机器/CI 上没这些会话），不假装通过。
 * 只读：直接 readFileSync 主人的 .state/sessions，不写、不复制、不改名。
 *
 * 用法：node scripts/check-real-sessions-contract.mjs [--limit=8]
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';

const argLimit = process.argv.find((a) => a.startsWith('--limit='));
const LIMIT = Math.max(1, Math.min(30, Number(argLimit ? argLimit.split('=')[1] : 8) || 8));
const SESS_DIR = join(homedir(), 'AppData', 'Roaming', String.fromCharCode(0x5c0f, 0x9c7c) + 'Agent', 'data', '.state', 'sessions');

let pass = 0;
let fail = 0;
const ok = (c, n, x) => {
  if (c) { pass += 1; console.log('[ok] ' + n); }
  else { fail += 1; console.log('[FAIL] ' + n + (x ? '  -> ' + x : '')); }
};

function listSessions() {
  try {
    const files = readdirSync(SESS_DIR).filter((f) => f.endsWith('.json'));
    const out = [];
    for (const f of files) {
      try {
        const p = join(SESS_DIR, f);
        const d = JSON.parse(readFileSync(p, 'utf8'));
        const turns = Array.isArray(d.turns) ? d.turns : [];
        out.push({ id: String(d.id || f.replace(/\.json$/, '')), turns, mb: Math.round(statSync(p).size / 1048576 * 10) / 10 });
      } catch { /* 坏文件跳过 */ }
    }
    out.sort((a, b) => b.turns.length - a.turns.length);
    return out;
  } catch { return []; }
}

const all = listSessions();
if (!all.length) {
  console.log('[--] 跳过：这台机器上没有主人真实会话目录（' + SESS_DIR + '）');
  console.log('');
  console.log('──── 真实会话契约：0 过 / 0 挂（跳过）────');
  process.exit(0);
}
console.log('真实会话目录里共 ' + all.length + ' 个，取消息最多的 ' + Math.min(LIMIT, all.length) + ' 个验契约');

globalThis.window = globalThis.window || {};
const ui = await import(pathToFileURL(join(import.meta.dirname, '..', 'src-ui', 'items.js')).href);
const buildMerged = ui.buildMerged;

const textOfItem = (it) => {
  if (!it) return '';
  if (Array.isArray(it.bubbles)) return it.bubbles.map((b) => String(b || '')).join('');
  return String(it.text || '');
};
const textLen = (s) => String(s == null ? '' : s).length;

let checked = 0;
for (const s of all.slice(0, LIMIT)) {
  const snapshot = {
    sid: s.id,
    turns: s.turns,
    live: null,
    pendingUser: [],
    notes: [],
    windowStart: 0,
    running: false,
  };
  let merged = null;
  let threw = null;
  try { merged = buildMerged(snapshot); } catch (e) { threw = e; }
  ok(!threw, s.id + ' · buildMerged 不抛错', threw ? String(threw.message).slice(0, 120) : '');
  if (!merged) continue;
  const items = Array.isArray(merged.items) ? merged.items : [];
  checked += 1;

  /* ① 不丢字 */
  const srcLen = s.turns.reduce((n, t) => {
    const r = t && t.role;
    if (r !== 'assistant' && r !== 'user') return n;
    return n + textLen(t.text);
  }, 0);
  const outLen = items.reduce((n, it) => {
    if (!it) return n;
    if (it.kind === 'tool' || it.kind === 'think') return n;
    return n + textLen(textOfItem(it));
  }, 0);
  const keepRatio = srcLen ? outLen / srcLen : 1;
  ok(keepRatio >= 0.95, s.id + ' · 正文不丢（保留率 ≥95%）', Math.round(keepRatio * 1000) / 10 + '%（源 ' + srcLen + ' 字 → 屏 ' + outLen + ' 字）');

  /* ② 不重复 key */
  const keys = items.map((it) => String((it && it.key) || ''));
  const seen = new Set();
  const dup = [];
  for (const k of keys) { if (!k) continue; if (seen.has(k)) dup.push(k); else seen.add(k); }
  ok(dup.length === 0, s.id + ' · item key 不重复', dup.slice(0, 3).join(','));
  ok(keys.every((k) => k.length > 0), s.id + ' · 每条 item 都有 key');

  /* ③ 不空壳 */
  const emptyAsst = items.filter((it) => {
    if (!it || it.kind !== 'assistant') return false;
    const txt = textOfItem(it).trim();
    const think = String(it.reasoning || '').trim();
    const hasTools = Array.isArray(it.tool_calls) && it.tool_calls.length > 0;
    return !txt && !think && !hasTools;
  });
  ok(emptyAsst.length === 0, s.id + ' · 没有空壳 assistant 行', '空壳 ' + emptyAsst.length + ' 条');
}

ok(checked >= 1, '至少真验到一个真实会话', '验了 ' + checked + ' 个');

console.log('');
console.log('──── 真实会话契约：' + pass + ' 过 / ' + fail + ' 挂（' + checked + ' 个会话）────');
process.exit(fail ? 1 : 0);
