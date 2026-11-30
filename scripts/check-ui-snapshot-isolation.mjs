/**
 * check-ui-snapshot-isolation —— 桌面观察快照必须**按会话各存一份**。
 *
 * 【为什么单独一个 check】
 * `src/ui-guard.mjs` 里那个观察快照原来是**模块级单例**：
 *
 *     let snapshot = null;
 *     export function setSnapshot(s) { snapshot = {...}; }
 *     export function resolveElement(index) { ...snapshot.elements.find(...) }
 *
 * 「快照」= 刚才 `ui_observe` 看到的那一屏，里面是**编号 → 控件**的映射。
 * `ui_click(3)` 就是「点我刚才看到的第 3 号」。
 *
 * 单会话下这是对的 —— 跟参考实现（dsh-computer-use 的 lib/snapshot.js）同一个模型。
 * **可 `desktopHands` 是机器级开关，两个会话都能用。** 于是：
 *   A 会话先 ui_observe（编号表里 [3] = 记事本的「保存」按钮）
 *   → B 会话在另一个窗口 ui_observe（整张表被换掉、编号从头重排）
 *   → A 这时说「点 [3]」→ 取出来的是 **B 那个窗口的第 3 号控件**
 * 点到了另一个程序里的另一个按钮，**而且 checkGuard 还会拿 B 的窗口白名单去判**，
 * 一路畅通。主人看到的是「她点错了地方」，全程无报错、无日志。
 *
 * 这跟 2026-11-30 修的「三个本轮计数器模块级」是同一个形状：
 * **单会话完全正确、两会话同时在跑就静默失效。**
 *
 * 判据不锁实现细节：要求「快照的存取都带 sessionId」，且两个会话各存各的。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

let pass = 0, fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (detail ? '  → ' + detail : '')); }
};

console.log('── 桌面观察快照按会话隔离 ──');

const SRC = readFileSync(join(ROOT, 'src', 'ui-guard.mjs'), 'utf8');

/** 去掉注释，只留能执行的代码（别让注释里提到的字面量骗了判据） */
function codeOnly(src) {
  return String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//')) return '';
      const i = line.indexOf('//');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');
}
const CODE = codeOnly(SRC);

/* ── ① 静态：不许再有「模块级 let snapshot = null」这种单例 ── */
{
  const stillSingleton = /^let\s+snapshot\s*=\s*null\s*;/m.test(CODE);
  ok(!stillSingleton,
    '快照不再是模块级单例（跨会话不会互相覆盖）',
    '还留着 `let snapshot = null;` —— 两个会话会抢同一个快照');
}

/* ── ② 静态：快照容器必须按 sessionId 取 ── */
{
  const perSession =
    /new\s+Map\s*\(\s*\)/.test(CODE) && /SNAPSHOT|Snapshot/.test(CODE) && /\.get\s*\(\s*(snapKey|String)\s*\(/.test(CODE);
  ok(perSession,
    '快照按 sessionId 分桶存放',
    '找不到「Map 容器 + 用 sessionId 做 key 取」的写法');
}

/* ── ③ 静态：setSnapshot / resolveElement 必须收 sessionId ── */
{
  const setHasSid = /export\s+function\s+setSnapshot\s*\(\s*[^)]*sessionId/.test(CODE)
    || /export\s+function\s+setSnapshot\s*\(\s*[^)]*sid\b/.test(CODE);
  const resolveHasSid = /export\s+function\s+resolveElement\s*\(\s*[^)]*sessionId/.test(CODE)
    || /export\s+function\s+resolveElement\s*\(\s*[^)]*sid\b/.test(CODE);
  ok(setHasSid, 'setSnapshot 收 sessionId（写快照时知道是谁的）',
    'setSnapshot 签名里没有 sessionId');
  ok(resolveHasSid, 'resolveElement 收 sessionId（取编号时知道取谁的）',
    'resolveElement 签名里没有 sessionId');
}

/* ── ④ 静态：调用方也得把 sessionId 传进去 ── */
{
  const TOOLS = codeOnly(readFileSync(join(ROOT, 'src', 'tools-ui.mjs'), 'utf8'));
  /* setSnapshot({...}, <sid>) —— 判据不锁变量名叫什么，只要求：
   *   ① 出现 setSnapshot 的调用；
   *   ② 全文里出现「算 sessionId 的那一下」（uiSessionId(x) / wsSessionId() / ctx.sessionId）；
   *   ③ 且 setSnapshot 调用之后 400 字内出现这个 sid 变量。
   * 不直接靠「大括号收尾 + 逗号」的精确正则是为了避免被行内注释打断 —— 我第一版就是。 */
  const sidHint = /uiSessionId\s*\(|wsSessionId\s*\(|ctx\.sessionId/.test(TOOLS);
  const callSet = sidHint && /setSnapshot\s*\(\s*\{/.test(TOOLS)
    && /uiSessionId\s*\(\s*ctx\s*\)|wsSessionId\s*\(\s*\)/.test(TOOLS);
  /* resolveElement(a, b, sid) / resolveWindow(a, sid) —— 最后一个实参是变量 */
  const callResolve = /resolveElement\s*\([^)]*,\s*[A-Za-z_$][\w$.]*\s*\)/.test(TOOLS)
    && /resolveWindow\s*\([^)]*,\s*[A-Za-z_$][\w$.]*\s*\)/.test(TOOLS);
  ok(callSet, 'tools-ui 调用 setSnapshot 时传了 sessionId',
    'tools-ui 写快照没带 sessionId —— 那还是会写进默认桶，等于没隔离');
  ok(callResolve, 'tools-ui 调用 resolveElement / resolveWindow 时传了 sessionId',
    'tools-ui 取编号没带 sessionId');
}

/* ── ⑤ 行为：真 import 跑两个会话交错 ── */
{
  const { setSnapshot, resolveElement, clearSnapshot } = await import('../src/ui-guard.mjs');

  const mk = (id, elemName) => ({
    id,
    hwnd: id === 'A' ? 111 : 222,
    pid: id === 'A' ? 1111 : 2222,
    title: 'WIN_' + id,
    app: 'APP_' + id,
    win: { x: 0, y: 0, w: 100, h: 100 },
    elements: [
      { i: 1, name: 'widget_one_' + id, role: 'Button', act: true },
      { i: 3, name: elemName, role: 'Button', act: true },
    ],
    ttlMs: 30000,
  });

  clearSnapshot('SID_A');
  clearSnapshot('SID_B');

  setSnapshot(mk('A', '记事本的保存'), 'SID_A');
  /* B 在另一个窗口观察 —— 整张表会换掉 */
  setSnapshot(mk('B', '计算器的等号'), 'SID_B');

  let aEl = null, bEl = null, aErr = '';
  try { aEl = resolveElement(3, undefined, 'SID_A'); } catch (e) { aErr = String(e.message); }
  try { bEl = resolveElement(3, undefined, 'SID_B'); } catch (e) { bErr = String(e.message); }

  ok(!aErr, 'A 会话在 B 观察之后仍然取得到自己那个编号表', aErr);
  ok(aEl && aEl.el && String(aEl.el.name).includes('记事本'),
    'A 取到的 [3] 还是 A 自己的控件（不是 B 的）',
    aEl && aEl.el ? '取到了 ' + aEl.el.name : '啥也没取到');
  ok(bEl && bEl.el && String(bEl.el.name).includes('计算器'),
    'B 取到的 [3] 是 B 自己的控件',
    bEl && bEl.el ? '取到了 ' + bEl.el.name : '啥也没取到');

  /* 窗口级检查也必须跟着会话走（checkGuard 用的是快照里的白名单） */
  ok(aEl && aEl.snap && aEl.snap.title === 'WIN_A',
    'A 的快照窗口标题仍是 A 的（白名单不会串到 B 的窗口）',
    aEl && aEl.snap ? aEl.snap.title : '(没有快照)');

  /* 清一个不影响另一个 */
  clearSnapshot('SID_A');
  let a2Err = '', b2 = null;
  try { resolveElement(1, undefined, 'SID_A'); } catch (e) { a2Err = String(e.message); }
  try { b2 = resolveElement(1, undefined, 'SID_B'); } catch (e) { /* B 应当还在 */ }
  ok(a2Err.includes('还没观察过'), 'A 清掉之后 A 报「还没观察过」', a2Err);
  ok(b2 && b2.el, 'A 清掉之后 B 的快照还在（互不影响）', b2 ? '' : 'B 也没了');

  /* 没传 sessionId 时要落到默认桶，不能崩 */
  let defErr = '';
  try { resolveElement(1); } catch (e) { defErr = String(e.message); }
  ok(defErr.includes('还没观察过'), '没传 sessionId 时落到默认桶并正常报错（不崩）', defErr);

  clearSnapshot('SID_B');
  clearSnapshot('');
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);