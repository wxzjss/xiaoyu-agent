#!/usr/bin/env node
/**
 * 门禁：正文不许被工具卡腰斩（2026-11-22 主人报案）
 *
 * ── 病是什么 ──
 *
 * 主人截图：她说的话在「现在查生成中（ass」就断了，下面紧接工具柜。
 * 而会话文件里那一条是完整的 45 字：
 *    「插话这半边已经落盘了。现在查生成中（assistant 说的话、工具结果）是不是实时落盘：」
 * 屏上只有 21 字 —— **差的正好 24 字**。
 *
 * ── 根在哪 ──
 *
 * llm.mjs 有个 `createXmlCallGuard`，用来把「正文里混进来的工具调用标记」
 * （<tool_call / <invoke / 真实工具名…）先扣住、别漏到屏幕上。
 * 它原来的实现是写死 `KEEP = 24`：**不管后面还有没有字**，永远把最后 24 个字符
 * 扣在手里，等 `flush()` 才交。
 *
 * 于是只要一段正文后面跟着工具调用：
 *   ① 工具调用先交 → 屏幕上是「正文少了最后 24 字」+ 工具卡
 *   ② 那 24 字要等整条流结束才补出来 —— 有时补在工具卡后面，有时干脆没补上
 * 主人看到的就是「话说一半被工具截成两截」。
 *
 * ── 怎么改的 ──
 *
 * 不再「永远留 24 字」，改成**只扣真正像标记开头的尾巴**：
 *   · 尾巴里最后一个 '<' 后面那串，确实是某个工具名的前缀 → 扣着（该扣）
 *   · 别的任何情况 → 一个字都不扣，立刻放出去
 *
 * 这条门禁钉住三件事：
 *   1. 普通正文（含中文标点、英文括号、数学符号 a<b）逐字喂完，一个字都不许少；
 *   2. 真标记被切在两块中间时，仍然一个字都不许漏到屏上（不能为了修 1 把守卫废了）；
 *   3. 正文完了紧跟标记 → 交出去的正文字节 = 全文（这是原来断掉的那 24 字）。
 */
import { createXmlCallGuard } from '../src/llm.mjs';

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  → ' + extra : '')); }
};

/** 逐字（或按指定块长）喂完，返回屏上收到的全部文本 */
function feedAll(guard, text, chunk = 1) {
  let out = '';
  for (let i = 0; i < text.length; i += chunk) out += guard.feed(text.slice(i, i + chunk));
  out += guard.flush();
  return out;
}

console.log('\n=== 一、主人截图里那条原话（45 字）===');
{
  const FULL = '插话这半边已经落盘了。现在查生成中（assistant 说的话、工具结果）是不是实时落盘：';
  for (const chunk of [1, 2, 3, 7]) {
    const g = createXmlCallGuard(['run_command', 'read_file']);
    const shown = feedAll(g, FULL, chunk);
    ok(shown === FULL, '按 ' + chunk + ' 字切块喂，屏上一个字不少', '屏上 ' + shown.length + ' / 全文 ' + FULL.length);
  }
}

console.log('\n=== 二、正文后面紧跟工具标记（原来断的正是这里）===');
{
  const g = createXmlCallGuard(['run_command']);
  const say = '我这就去看看那段代码，找到了再告诉你';
  let shown = '';
  // 正文先吐完（模拟模型一边说话）
  for (let i = 0; i < say.length; i += 2) shown += g.feed(say.slice(i, i + 2));
  // 此刻模型开始发工具调用 —— 关键：正文必须已经全部到屏上，不能还压着 24 字
  ok(shown === say, '工具调用到来那一刻，正文已经完整上屏', '屏上「' + shown + '」');
  // 标记本身一个字都不许漏
  const mark = '<tool_call name="run_command">{"command":"ls"}</tool_call>';
  const leaked = g.feed(mark) + g.flush();
  ok(leaked === '', '工具标记一个字都没漏到屏幕上', JSON.stringify(leaked));
  ok(g.hit === true, '守卫认出了这是工具调用');
}

console.log('\n=== 三、标记被切在两块中间（守卫的本职，不能被改坏）===');
{
  const g = createXmlCallGuard(['run_command']);
  const o1 = g.feed('先看一眼<t');
  const o2 = g.feed('ool_call name="run_command">{"command":"x"}</tool_call>');
  ok(o1 === '先看一眼', '前半块：< 之前的正文照常放出，<t 被扣住', JSON.stringify(o1));
  ok(o2 === '', '后半块：整个标记被扣下，一个字不漏', JSON.stringify(o2));
  ok(g.hit === true, '跨块也认得出标记');
}

console.log('\n=== 四、正文里本来就有尖括号（绝不能被误扣）===');
{
  const cases = [
    '如果 a<b 那么 b>a，这就是数学里的小于号',
    'HTML 里 <div> 是块级标签，<span> 是行内标签',
    '用法是 list<int>，泛型写法，别当成工具调用',
    '我看了 3 < 5 这个条件，成立',
    '<这是中文尖括号，不是标记',
  ];
  for (const c of cases) {
    const g = createXmlCallGuard(['run_command', 'read_file']);
    const shown = feedAll(g, c, 1);
    ok(shown === c, '完整不扣：' + c.slice(0, 18), JSON.stringify(shown));
  }
}

console.log('\n=== 五、长正文逐字喂（打字机式，最坏情况）===');
{
  const long = ('主人你看，这里有个 a<b 的式子，还有 <div> 标签，以及 3<4 这类比较。' +
    '工具名 run_command 出现在正文里也不该被扣。').repeat(30);
  const g = createXmlCallGuard(['run_command', 'read_file', 'plan']);
  const shown = feedAll(g, long, 1);
  ok(shown === long, '长正文逐字喂完整无损（' + long.length + ' 字）', shown.length + ' / ' + long.length);
}

console.log('\n=== 六、真工具名开头但其实是正文（白名单外的词）===');
{
  const g = createXmlCallGuard(['run_command']);
  const s = '这个函数叫 runner，不是 run_command 那个工具';
  const shown = feedAll(g, s, 1);
  ok(shown === s, '长于工具名的词不被当成标记前缀', JSON.stringify(shown));
}

console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
process.exit(fail ? 1 : 0);
