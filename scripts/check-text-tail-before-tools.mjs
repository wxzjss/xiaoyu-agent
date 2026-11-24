/**
 * 【2026-11-19 新增·「话说到一半被工具截断」的守卫】
 *
 * 主人报：「小鱼Agent 里的 AI 说话总是没说完就被截断了」（截图里只有「（耳朵」）。
 *
 * 真因（算出来的，一字不差）：
 *   · 落盘那一整句是 27 个字：「（耳朵竖起来）主人～给模型加新地址，我先找到那一行喵。」
 *   · 直播里 text 事件只有 3 个字：「（耳朵」，后面紧跟 16 个 tool_start。
 *   · XML 守护器为了防「标记被切在两块中间」，**一直扣着最后 24 个字符**。
 *     27 - 24 = 3 —— 正好对上。
 *
 * 原来那 24 字要等整条流结束才交，可工具调用是先交的，于是屏幕上的顺序成了
 * 「正文前 3 个字 → 一串工具卡 → 剩下 24 个字」，看着就是话说一半被工具截断。
 *
 * 现在：确定要交工具调用时，**先把守护器扣着的尾巴 flush 出去**，再交工具调用。
 * 这条检查钉两件事：
 *   ① 机制在：守护器确实扣 24 字符，flush 能原样交出来；
 *   ② 顺序对：源码里 flush 出现在每一处交 tool_calls 之前（三处：正常 finish、
 *      [DONE] 兜底、断流 catch）。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url)).replace(/[\\/]scripts$/, '');
const llm = await import(pathToFileURL(join(ROOT, 'src', 'llm.mjs')).href);

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  [ok]', name, detail); }
  else { fail++; console.log('  [!!]', name, detail); }
};

/* ══ ① 机制：正文一个字都不许扣（2026-11-22 改判） ══
 *
 * 原来这一节断言的是「守护器扣 24 字、flush 才交」——
 * 那正是把话说一半截断的病根（27 字只上屏 3 字）。
 * 2026-11-22 已改成「只扣真正像标记开头的尾巴」，普通正文立刻放行。
 * 所以这里反过来钉：27 字必须**一次性完整**放出来，一个字都不许剩。
 */
{
  const g = llm.createXmlCallGuard([]);
  const body = '（耳朵竖起来）主人～给模型加新地址，我先找到那一行喵。';
  ok('① 夹具正好 27 个字（和主人那次一样）', body.length === 27, '实际 ' + body.length + ' 字');
  /* 按字喂（最坏情况：打字机式流），一个字都不许少 */
  let shown = '';
  for (const ch of body) shown += g.feed(ch);
  ok('① 逐字喂完，27 个字全部上屏（不再扣 24 字）',
    shown === body && shown.length === 27,
    '实际 ' + shown.length + ' 字：' + JSON.stringify(shown.slice(-14)));
  const tail = g.flush();
  ok('① flush 没有残留（正文已经交干净）', tail === '', JSON.stringify(tail));
}

/* ══ ② 顺序：源码里每一处交 tool_calls 之前都有 flush ══ */
{
  const src = readFileSync(join(ROOT, 'src', 'llm.mjs'), 'utf8');
  /* 按出现顺序切开，逐段检查「这一段里 flush 的下标 < yield tool_calls 的下标」 */
  /* 只统计「从流式累积器里交出去」的那几处（带 acc.values()）。
   * XML 解析那一处（toolCalls: _xc）不需要前置 flush —— 它本来就从整段文本里
   * 解析出来的，不存在「扣着的尾巴还没交」的问题。 */
  const sites = [];
  const re = /yield \{\s*type: 'tool_calls',\s*toolCalls: \[\.\.\.acc\.values\(\)\]/g;
  let m;
  while ((m = re.exec(src))) sites.push(m.index);
  ok('② 找到 3 处从流里交付工具调用（正常 / [DONE] / 断流）', sites.length === 3, '实际 ' + sites.length + ' 处');

  let bad = 0;
  for (const i of sites) {
    /* 往前 1200 字符内找最近一次 _xmlGuard.flush()，且必须比这一行更靠前 */
    const from = Math.max(0, i - 1200);
    const before = src.slice(from, i);
    if (!/_xmlGuard\.flush\(\)/.test(before)) bad++;
  }
  ok('② 每一处都先 flush 再交工具（话不会被工具截断）', bad === 0,
    bad ? bad + ' 处漏了' : '三处都在');

  /* 反向守卫：别有人把 flush 挪到 tool_calls 后面（那样等于没修）。
   *
   * 【2026-11-24 修·别拿固定字符数赌】
   * 这里原来写 `[\s\S]{0,900}?`，后来放宽到 1600，还是红 —— 实测
   * 从 `[DONE]` 分支头到 `yield tool_calls` 现在**隔 3552 字符**
   * （中间塞了 P1-1 的 _lenCut 注释、flush、截断标记）。
   * 数字跟着注释一起长大，这种判据永远追不上。
   *
   * 改成切出整个 `[DONE]` 分支段落，再断言「段内既有 flush、且 flush 在 yield 之前」。
   * 语义清楚，加多少注释都不受影响。
   */
  const doneAt = src.indexOf("if (!payload || payload === '[DONE]')");
  const doneSeg = doneAt >= 0 ? src.slice(doneAt, doneAt + 6000) : '';
  const doneFlush = doneSeg.indexOf('_xmlGuard.flush()');
  const doneYield = doneSeg.indexOf("yield { type: 'tool_calls'");
  ok('② [DONE] 兜底分支里也是先 flush 后交',
    doneSeg.length > 0 && doneFlush >= 0 && doneYield >= 0 && doneFlush < doneYield,
    'flush@' + doneFlush + ' / yield@' + doneYield + '（间隔 ' + (doneYield - doneFlush) + '）');
}

console.log('\n工具截断正文：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
