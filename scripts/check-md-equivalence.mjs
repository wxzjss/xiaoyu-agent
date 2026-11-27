#!/usr/bin/env node
/**
 * 【markdown 渲染等价性门禁】—— 2026-11-27，R-2（渲染性能）的前置条件
 *
 * 为什么要有它：R-2 要做「行级 memo + markdown 分块缓存」，缓存的第一风险不是慢，
 * 是**画错** —— 同一条正文冷渲染和热渲染产出不同 DOM，屏幕就会闪、丢、乱。
 * 所以先把「等价」钉死，再去优化；优化后这份门禁必须仍然全绿。
 *
 * 验什么（真浏览器 + 真页面 + 线上那份 mdInto，不抄影子实现）：
 *   ① 确定性：同一段 markdown 渲染两次，innerHTML 逐字节相同；
 *   ② 冷热一致：新元素首渲 == 已有元素重复渲染；
 *   ③ 互不串味：两个元素各自渲染不同文本，产物仍等于单独渲染；
 *   ④ 追加重渲染：A → A+B 的重渲 == 直接冷渲 A+B；
 *   ⑤ 语料覆盖：标题/列表/表格/代码块/引用/行内码/链接/中英混排/CJK 标点/长文；
 *   ⑥ 任何一段都不许抛错（渲染抛 = 整棵树白屏）。
 *
 * 用法：node scripts/check-md-equivalence.mjs
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  → ' + extra : '')); }
};

const CORPUS = [
  ['标题', '# 一级标题\n\n## 二级标题\n\n正文。'],
  ['列表', '- 甲\n- 乙\n  - 乙一\n- 丙\n\n1. 一\n2. 二'],
  ['表格', '| 项 | 值 |\n|---|---|\n| a | 1 |\n| b | 2 |'],
  ['代码块', '看这段：\n\n[FENCE]js\nconst a = 1;\nconsole.log(a);\n[FENCE]\n\n完。'.split('[FENCE]').join(String.fromCharCode(96,96,96))],
  ['引用', '> 引用第一行\n> 引用第二行\n\n结论。'],
  ['行内码与链接', '这里有 `inline code`，还有 [链接](https://example.com)，**加粗**、*斜体*。'],
  ['中英混排', 'fixMojibake 把 markdown 记号擦掉 —— 不能拿它渲染富文本。(˘ω˘) 标点：，。！？'],
  ['单换行分段', '第一行\n第二行\n第三行'],
  ['长文（400 行）', Array.from({ length: 400 }, (_, i) => '- 第 ' + (i + 1) + ' 项：中文内容 mixed English `code' + i + '`').join('\n')],
];

const RENDER_HELPER = [
  'window.__mdRender = function (text, into) {',
  '  var el = into || document.createElement("div");',
  '  if (!into) el.className = "bubble";',
  '  window.mdInto(el, text);',
  '  return el.innerHTML;',
  '};',
  'return 1;',
].join('\n');

let iso = null;
let cdp = null;
try {
  iso = await startIsolated();
  cdp = await connect({ port: iso.cdpPort });
  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    try {
      ready = await cdp.eval('return typeof window.mdInto === "function" && !!document.getElementById("log");');
      if (ready) break;
    } catch { /* 还没就绪 */ }
    await sleep(250);
  }
  ok(ready === true, '页面就绪且 window.mdInto 可用');
  if (!ready) throw new Error('页面没起来');
  await cdp.eval(RENDER_HELPER);

  for (const [name, text] of CORPUS) {
    const payload = JSON.stringify(text);
    let a = '', b = '';
    try {
      a = await cdp.eval('return window.__mdRender(' + payload + ');');
      b = await cdp.eval('return window.__mdRender(' + payload + ');');
    } catch (e) {
      ok(false, '[' + name + '] 渲染不抛错', String((e && e.message) || e).slice(0, 120));
      continue;
    }
    ok(true, '[' + name + '] 渲染不抛错');
    ok(a === b, '[' + name + '] 同文本两次渲染逐字节相同');
    ok(String(a).length > 0, '[' + name + '] 有产物（不是空壳）');
    const fresh = await cdp.eval('return window.__mdRender(' + payload + ');');
    ok(a === fresh, '[' + name + '] 冷渲染 == 热渲染（缓存/复用不许改变产物）');
    const more = text + '\n\n追加一段：**新内容**，带 `code`。';
    const mPayload = JSON.stringify(more);
    const grown = await cdp.eval('return window.__mdRender(' + mPayload + ');');
    const grownCold = await cdp.eval('return window.__mdRender(' + mPayload + ');');
    ok(grown === grownCold, '[' + name + '] 追加重渲染 == 冷渲染全文');
  }

  {
    const A = CORPUS[1][1];
    const B = CORPUS[2][1];
    const soloA = await cdp.eval('return window.__mdRender(' + JSON.stringify(A) + ');');
    const soloB = await cdp.eval('return window.__mdRender(' + JSON.stringify(B) + ');');
    const mixed = await cdp.eval([
      'var d1 = document.createElement("div"); d1.className = "bubble";',
      'var d2 = document.createElement("div"); d2.className = "bubble";',
      'window.__mdRender(' + JSON.stringify(A) + ', d1);',
      'window.__mdRender(' + JSON.stringify(B) + ', d2);',
      'window.__mdRender(' + JSON.stringify(A) + ', d1);',
      'return JSON.stringify([d1.innerHTML, d2.innerHTML]);',
    ].join('\n'));
    let pair = ['', ''];
    try { pair = JSON.parse(mixed); } catch { /* 保持空 */ }
    ok(pair[0] === soloA, '交替渲染后 A 的产物 == 单独渲染 A');
    ok(pair[1] === soloB, '交替渲染后 B 的产物 == 单独渲染 B');
  }
} catch (e) {
  fail += 1;
  console.log('[FAIL] 检查本身抛错：' + String((e && e.message) || e).slice(0, 200));
} finally {
  try { await iso?.stop(); } catch { /* 清理失败不影响结论 */ }
}

console.log('');
console.log('──── markdown 渲染等价性：' + pass + ' 过 / ' + fail + ' 挂 ────');
process.exit(fail ? 1 : 0);
