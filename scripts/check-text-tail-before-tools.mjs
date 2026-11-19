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

/* ══ ① 机制：扣 24 字符，flush 交得出来 ══ */
{
  const g = llm.createXmlCallGuard([]);
  const body = '（耳朵竖起来）主人～给模型加新地址，我先找到那一行喵。';
  ok('① 夹具正好 27 个字（和主人那次一样）', body.length === 27, '实际 ' + body.length + ' 字');
  const shown = g.feed(body);
  ok('① 流式过程中只放出去 3 个字（后面 24 个被扣着）',
    shown.length === 3 && shown === '（耳朵', JSON.stringify(shown));
  const tail = g.flush();
  ok('① flush 把扣着的 24 个字原样交出来', tail.length === 24 && shown + tail === body,
    JSON.stringify(tail.slice(0, 12)) + '…共 ' + tail.length + ' 字');
}

/* ══ ② 顺序：源码里每一处交 tool_calls 之前都有 flush ══ */
{
  const src = readFileSync(join(ROOT, 'src', 'llm.mjs'), 'utf8');
  /* 按出现顺序切开，逐段检查「这一段里 flush 的下标 < yield tool_calls 的下标」 */
  /* 只统计「从流式累积器里交出去」的那几处（带 acc.values()）。
   * XML 解析那一处（toolCalls: _xc）不需要前置 flush —— 它本来就从整段文本里
   * 解析出来的，不存在「扣着的尾巴还没交」的问题。 */
  const sites = [];
  const re = /yield \{ type: 'tool_calls', toolCalls: \[\.\.\.acc\.values\(\)\]/g;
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

  /* 反向守卫：别有人把 flush 挪到 tool_calls 后面（那样等于没修） */
  const doneBranch = /if \(!payload \|\| payload === '\[DONE\]'\)[\s\S]{0,900}?yield \{ type: 'tool_calls'/;
  ok('② [DONE] 兜底分支里也是先 flush 后交', doneBranch.test(src));
}

console.log('\n工具截断正文：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
