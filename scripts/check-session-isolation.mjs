#!/usr/bin/env node
/**
 * check-session-isolation.mjs — 【并发会话的工具上下文不许串台】
 *
 * 背景（2026-11-27 严检 P1）：
 *   `currentSessionId()` 原来读的是全局 CTX（`CTX.sessionId || 'default'`）。
 *   A/B 两个会话并发跑时，全局 CTX 挂的是「最后那个开跑的会话」——
 *   于是 A 会话里调工具，工具拿到的却是 B 的 sessionId。
 *
 *   这不是理论风险。会串的东西包括：记忆闸门（把 A 的记忆锁成只读）、
 *   功能开关（A 关了记忆、B 还开着）、文件落盘目录（A 的文件存进 B）、
 *   以及 `stashFileNow` 把文件挂到错误的会话上。
 *
 *   现在已改用 AsyncLocalStorage（ctxNow 优先取本异步链路那份）。
 *   但这条链极脆：谁把 `ctxNow()` 改回 `CTX`，上面那些就全串，
 *   而且**只在并发时暴露**，串行测试永远绿。
 *
 * 所以这条门禁专测「并发 + await 之后」的场景 —— 那才是真会串的时刻。
 *
 * 钉四件事：
 *   ① 并发跑三个会话，各自拿到的 id 必须都是自己的
 *   ② await 让出之后（异步链路已切换）仍然不串
 *   ③ 没有上下文时退回 'default'（老路径 / cli / 自检兼容）
 *   ④ 静态：currentSessionId 不许只读全局 CTX
 *
 * 跑法：node scripts/check-session-isolation.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('工具上下文 / 并发会话不许串台');

/* ── ④ 静态：不许只读全局 CTX ── */
{
  const src = fs.readFileSync(path.join(ROOT, 'src/tools.mjs'), 'utf8');
  const at = src.indexOf('export function currentSessionId(');
  const end = src.indexOf('\n}', at);
  const body = src.slice(at, end > 0 ? end + 2 : at + 900);
  t.ok('④currentSessionId 走 ctxNow()（不是裸读 CTX）', /ctxNow\s*\(/.test(body),
    /ctxNow\s*\(/.test(body) ? '' : '只读全局 CTX → 并发必串');
  t.ok('④没有「CTX.sessionId || default」这种裸读',
    !/return\s+CTX\.sessionId\s*\|\|/.test(body),
    '');
  const ctxSrc = fs.readFileSync(path.join(ROOT, 'src/tools.mjs'), 'utf8');
  t.ok('④ctxNow 确实基于 AsyncLocalStorage', /CTX_STORE\.getStore\s*\(\)/.test(ctxSrc),
    /CTX_STORE\.getStore\s*\(\)/.test(ctxSrc) ? '' : '没有 ALS，await 之后必然串');
}

/* ── ①②③ 真跑 ── */
{
  const tools = await import('file:///' + path.join(ROOT, 'src/tools.mjs').replace(/\\/g, '/'));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const got = [];

  async function one(sid, delay) {
    return tools.runWithToolContext({ sessionId: sid }, async () => {
      const before = tools.currentSessionId();
      await sleep(delay);
      const mid = tools.currentSessionId();
      await sleep(delay);
      const after = tools.currentSessionId();
      got.push({ sid, before, mid, after });
    });
  }

  /* 故意用不同的 sleep 让异步链路交错执行 */
  await Promise.all([one('iso-A', 25), one('iso-B', 3), one('iso-C', 12), one('iso-D', 18)]);

  const allRight = got.length === 4 && got.every((g) => g.before === g.sid && g.mid === g.sid && g.after === g.sid);
  t.ok('①并发四个会话，各自拿到的 id 都是自己的', allRight,
    allRight ? '' : JSON.stringify(got));
  t.ok('②await 让出之后仍然不串（两次取样都验了）',
    got.every((g) => g.mid === g.sid && g.after === g.sid),
    got.filter((g) => g.mid !== g.sid || g.after !== g.sid).map((g) => g.sid + '→' + g.mid + '/' + g.after).join(',') || '');

  /* ③ 没有上下文时退回 default */
  let bare = '';
  try { bare = tools.currentSessionId(); } catch (e) { bare = '（抛错：' + e.message + '）'; }
  t.ok('③没有上下文时退回 default（cli / 自检兼容）', bare === 'default',
    '实际拿到 ' + JSON.stringify(bare));
}

t.done();
