#!/usr/bin/env node
/**
 * 压缩过的会话，每轮重建 messages 时不许丢掉**前情**和**开场提示**。
 *
 * 【缺陷（2026-11-29 严检抓到，P0）】
 *
 * `runAgent` 每轮开头重建 system + context（agent.mjs 的 refreshSystem 那段）。
 * 摘旧 context 副本的判据原来是：
 *     rest.filter((m) => !m.context || isSummary(m) || m.resumeNote === true)
 * 只放行「摘要」和「续跑警告」。
 *
 * 这在**未压缩**会话里没问题：那种会话 messages[1] 是上轮留下的设定副本，
 * 走上面「只覆盖 content」的分支，数组原样不动。
 *
 * 但**已压缩**的会话 messages[1] 是摘要，走的是 else 重建分支 ——
 * 于是另外两条同样是 context:true 的活消息被一起当旧副本干掉：
 *   · 前情（`_prelude`）—— server 拼的「之前聊过的对话」
 *   · 开场提示（`_turnStartHint`）—— 「判断闲聊还是工作」「该起名了」都在里面
 *
 * 隔离复现：未压缩会话 前情✓ 开场✓；已压缩会话 前情✗ 开场✗，
 * 只留下摘要。也就是说**这个会话一旦压过，之后每轮都在没有前情、
 * 没有开场定调的状态下跑**，而且一句日志都不打。
 *
 * 【这个门禁怎么验】
 * 直接**从 agent.mjs 源码里抠出那一行判据**，把你写的那几条断言跑在它上面 ——
 * 而不是复刻一份我记忆里的判据（那样源码改坏了门禁还是绿的）。
 * 同时验「旧副本仍然被摘掉」，防止修完变成什么都不摘、context 越滚越肥。
 */
import './_isolate-env.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('上下文重建 / 前情与开场提示');

const AGENT = join(import.meta.dirname, '..', 'src', 'agent.mjs');
const SRC = readFileSync(AGENT, 'utf8');

/* ── ① 源码里判据必须显式提到这三类放行 ── */
{
  const idx = SRC.indexOf('const withoutCtx =');
  t.ok('① 找得到 withoutCtx 判据（不然下面全是假绿）', idx > 0);
  const block = idx > 0 ? SRC.slice(idx, idx + 600) : '';
  t.ok('① 判据放行「摘要」', /isSummary\s*\(/.test(block));
  t.ok('① 判据放行「续跑警告」（resumeNote）', /resumeNote/.test(block));
  t.ok('① 判据放行「前情」（_prelude）', /_prelude/.test(block));
  t.ok('① 判据放行「开场提示」（_turnStartHint）', /_turnStartHint/.test(block));
}

/* ── ② 标记真的由生成处打上（不是只在过滤处写了个永远不成立的名字）── */
{
  const PRELUDE = readFileSync(join(import.meta.dirname, '..', 'src', 'prelude.mjs'), 'utf8');
  t.ok('② preludeContextMessage 返回的消息带 _prelude', /_prelude:\s*true/.test(PRELUDE));

  const SERVER = readFileSync(join(import.meta.dirname, '..', 'src', 'server.mjs'), 'utf8');
  t.ok('② 开场提示那条消息带 _turnStartHint', /_turnStartHint:\s*true/.test(SERVER));
  /**
   * 开场提示必须是 context 消息，否则它会被当成真对话写进历史。
   * 定位要**从标记往前找**（`_turnStartHint: true` 出现处），
   * 不能用 indexOf('每轮开始·第一条') —— 那串字在上方注释里先出现一次，
   * 一刀切下去正好切到注释块，断言就永远是假的。
   */
  const markAt = SERVER.indexOf('_turnStartHint: true');
  const hintBlock = markAt > 0 ? SERVER.slice(Math.max(0, markAt - 900), markAt) : '';
  t.ok('② 开场提示是 context 消息（不进历史）',
    /context:\s*true/.test(hintBlock) && /每轮开始·第一条/.test(hintBlock),
    hintBlock.slice(-80).replace(/\s+/g, ' '));
}

/* ── ③ 行为验证：用源码里那行判据真跑四种会话形态 ── */
{
  /* 从源码抠出 filter 的判据体，做成可调用函数 —— 源码改坏了这里会跟着坏 */
  const idx = SRC.indexOf('const withoutCtx =');
  const block = idx > 0 ? SRC.slice(idx, idx + 600) : '';
  /* 抽出 `rest.filter((m) => ...)` 里的箭头函数体 */
  const m = /rest\.filter\(\s*\(m\)\s*=>\s*([\s\S]*?)\);/.exec(block);
  t.ok('③ 能从源码里抽出判据表达式', !!m, m ? m[1].replace(/\s+/g, ' ').slice(0, 90) : '抽不出来');

  const rebuild = (messages) => {
    const isSummary = (x) => Boolean(x && x.summary);
    if (messages[1]?.role === 'user' && messages[1].context && !isSummary(messages[1])) {
      messages[1].content = '<<new ctx>>';
      return messages;
    }
    const rest = messages.filter((x) => x !== messages[0] || x.role !== 'system');
    const sys = messages[0]?.role === 'system' ? [{ role: 'system', content: '<<sys>>' }] : [];
    /* 用从源码抽出来的判据，不自己重写 */
    // eslint-disable-next-line no-new-func
    const keep = new Function('m', 'isSummary', 'return (' + m[1] + ');');
    return [...sys, { role: 'user', content: '<<new ctx>>', context: true }, ...rest.filter((x) => keep(x, isSummary))];
  };

  const ctxMsg = { role: 'user', content: '【设定副本】', context: true };
  const summary = { role: 'user', content: '【摘要】', context: true, summary: true };
  const prelude = { role: 'user', content: '【之前的对话】', context: true, _prelude: true };
  const hint = { role: 'user', content: '【每轮开始·第一条】', context: true, _turnStartHint: true };
  const resume = { role: 'user', content: '【续跑】', context: true, resumeNote: true };
  const u1 = { role: 'user', content: '你好' };
  const a1 = { role: 'assistant', content: '在' };

  const textsOf = (msgs) => rebuild(JSON.parse(JSON.stringify(msgs))).map((x) => String(x.content || '')).join('|');

  /* 未压缩：messages[1] 是旧设定副本 → 原样保留 */
  const a = textsOf([{ role: 'system', content: 's' }, ctxMsg, prelude, u1, a1, hint]);
  t.ok('③ 未压缩会话：前情还在', a.includes('【之前的对话】'));
  t.ok('③ 未压缩会话：开场提示还在', a.includes('每轮开始'));

  /* 已压缩：messages[1] 是摘要 → 走重建分支（这就是出事的那条） */
  const b = textsOf([{ role: 'system', content: 's' }, summary, prelude, u1, a1, hint]);
  t.ok('③ 已压缩会话：摘要还在', b.includes('【摘要】'));
  t.ok('③ 已压缩会话：**前情没被丢**', b.includes('【之前的对话】'));
  t.ok('③ 已压缩会话：**开场提示没被丢**', b.includes('每轮开始'));

  /* 已压缩 + 续跑警告 */
  const c = textsOf([{ role: 'system', content: 's' }, summary, prelude, u1, a1, hint, resume]);
  t.ok('③ 已压缩+续跑：三条都在', c.includes('【摘要】') && c.includes('【之前的对话】') && c.includes('【续跑】'));

  /* 旧副本必须仍然被摘掉 —— 修完不许变成「什么都留着」 */
  const d = textsOf([
    { role: 'system', content: 's' }, summary,
    { role: 'user', content: '【上个版本的设定副本】', context: true },
    prelude, u1, a1, hint,
  ]);
  t.ok('③ 上一轮留下的设定副本仍被摘掉（没变宽）', !d.includes('【上个版本的设定副本】'));
  t.ok('③ 摘旧副本的同时前情/开场仍在', d.includes('【之前的对话】') && d.includes('每轮开始'));
}

t.done();