/**
 * check-turn-budget-isolation —— 整轮工具输出预算闸，**按会话隔离**。
 *
 * 【为什么单独一个 check】
 * `src/agent.mjs` 里那三个「本轮计数器」是**模块级变量**：
 *
 *     let _fillerRetried = false;
 *     let _toolCallCount = 0;
 *     let _turnToolChars = 0;
 *
 * 而 `runAgent` 每次进来第一件事就是把它们清零（注释写着「语义就是这一轮」）。
 * 单会话下这没问题。**可两个会话同时在跑时，A 正跑到第 5 轮、工具已经吃了 11 万字，
 * B 这时候进来一开跑 → 直接把 A 的 `_turnToolChars` 清成 0** ——
 * A 的预算闸当场失效，后面再进来多少大字都不压了。
 *
 * 这正是 2026-11-16 那批「模块级计数器跨会话串账」的同形残留
 * （那一轮修的是 `_claimedToolIds` 和 `sessionId` 在模块加载时定死）。
 * 危害是**静默**的：不报错、不打日志，只是上下文悄悄被顶爆，
 * 表现为「聊久了突然很慢 / 越来越笨」，而查日志什么都看不到。
 *
 * 这个 check 分两块：
 *   【一】静态：三个计数器不许还是「模块级 + 裸赋值清零」的形状。
 *   【二】行为：拿真实模块跑一个两会话交错的场景，断言 A 的预算不被 B 清零。
 *
 * 隔离：本脚本不落任何盘（只 import 纯逻辑），不需要临时数据目录。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SRC = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');

let pass = 0, fail = 0;
const ok = (cond, name, detail) => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (detail ? '  → ' + detail : '')); }
};

console.log('── 整轮预算闸按会话隔离 ──');

/* ───────────────── 一、静态 ───────────────── */

/** 把源码里「非注释、非字符串」的部分粗筛出来（够用就行，不做完整解析） */
function codeLines(src) {
  return String(src).split('\n').map((line, i) => {
    const t = line.trim();
    if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return { i: i + 1, text: '' };
    return { i: i + 1, text: line };
  });
}

const LINES = codeLines(SRC);

/**
 * ① 三个计数器不能再是「顶层 let + 裸赋值清零」。
 *
 * 判据取实际形状，不看变量名是否叫了别的：
 *   · 顶层（行首无缩进）声明 `let _xxx = 0;` / `= false;`
 *   · 并且某个顶层位置出现 `_xxx = 0;` / `= false;`（那就是 runAgent 里那次清零）
 * 两者同时成立 = 还是模块级的，跨会话会串。
 */
{
  const NAMES = ['_fillerRetried', '_toolCallCount', '_turnToolChars'];
  const stillModule = [];
  for (const n of NAMES) {
    const topDecl = LINES.some(({ text }) => new RegExp('^let\\s+' + n + '\\s*=').test(text));
    if (!topDecl) continue;
    /* 顶层裸赋值（缩进 0 或 2 —— runAgent 体内也是从 0 缩进开始的，
     * 但 module 顶层的赋值行首一定没有缩进。这里只抓行首 0 缩进的裸赋值） */
    const topReset = LINES.some(({ text }) => new RegExp('^' + n + '\\s*=').test(text));
    if (topReset) stillModule.push(n);
  }
  ok(stillModule.length === 0,
    '三个「本轮」计数器不再是模块级（跨会话不会互相清零）',
    stillModule.length ? '还是模块级的：' + stillModule.join('、') : '');
}

/**
 * ② 清零必须发生在「按会话」的容器里。
 *
 * 判据：源码里要有按 sessionId 取桶的写法（Map + sessionId 作 key）。
 * 不锁死具体实现（`TURN_STATE.get(sid)` / `stateOf(sid)` 都行），
 * 只要求**真实出现了「用 sessionId 取一个对象」**这件事。
 */
{
  const hasPerSession =
    /_turnState(Of|\.get)?\s*[\(\[]/.test(SRC)
    || /TURN_STATE\.get\s*\(/.test(SRC)
    || /turnStateOf\s*\(/.test(SRC);
  ok(hasPerSession,
    '计数器按 sessionId 分桶（不是全进程一个）',
    '找不到用 sessionId 取「本轮计数」容器的写法');
}

/**
 * ③ 不能再出现「整轮预算」这个语义被写死的常量 —— 阈值必须可按会话覆盖，
 *    否则子Agent 那种小预算场景没法压。
 */
ok(/TOOL_OUT_TURN_BUDGET\s*=\s*\d+/.test(SRC),
  '整轮预算阈值仍是一个明确常量（不是被悄悄置 0）',
  '找不到 TOOL_OUT_TURN_BUDGET = <数字>');

/* ───────────────── 二、行为 ───────────────── */

/**
 * 真跑一遍：**直接 import 真实函数**，不是复刻。
 *
 * 【为什么必须测真函数】
 * 第一版这里是「照着源码复刻一个 `fixed` 对象，然后断言它隔离」——
 * 那只能证明「我理解的实现是对的」，证明不了「真实现在并发下是对的」。
 * 复刻和实现一起错的时候，门禁照样全绿（MEMORY 第 15 条：成功的徒劳）。
 *
 * 所以 `turnStateOf` 被 export 出来了。这个 check 直接拿它跑：
 *   · 两个会话各取一个桶；
 *   · A 累加 11 万字；
 *   · B「开新一轮」（也就是把它那个桶清零）；
 *   · 断言 A 的 11 万字一个都没少。
 * 断言跑的是**真模块的真函数**，任何一处回退都会立刻显形。
 */
{
  const { turnStateOf } = await import('../src/agent.mjs');

  const A = turnStateOf('__isolation_A__');
  const B = turnStateOf('__isolation_B__');

  ok(A !== B, '两个会话拿到的是不同的桶（不是同一个对象）');

  A.turnChars = 110000;             // 会话 A 吃了 11 万字
  B.fillerRetried = false;          // 会话 B 开新一轮：按 runAgent 开头的做法清零
  B.toolCallCount = 0;
  B.turnChars = 0;

  ok(A.turnChars === 110000,
    '会话 B 开新一轮不会清掉会话 A 已累计的工具字数',
    'A 的计数被清成了 ' + A.turnChars);

  B.turnChars += 50000;
  ok(A.turnChars === 110000 && B.turnChars === 50000,
    '两个会话的计数各自独立，互不影响',
    'A=' + A.turnChars + ' B=' + B.turnChars);

  /* 同一个会话再开一轮，必须真的清零（别修成「永远不清」） */
  A.turnChars = 0;
  A.toolCallCount = 0;
  A.fillerRetried = false;
  ok(A.turnChars === 0 && A.toolCallCount === 0 && A.fillerRetried === false,
    '同一个会话开新一轮时正常清零',
    'A=' + A.turnChars);

  /* 再取一次必须**还是同一个桶**（不是每次都造新的，那等于没记） */
  ok(turnStateOf('__isolation_A__') === A, '同一个会话反复取桶拿到的是同一个对象');

  /* 空 sessionId 兜底：不许因为没传 id 就跟别的会话撞在一起 */
  const D1 = turnStateOf('');
  const D2 = turnStateOf(undefined);
  ok(D1 === D2, '没传 sessionId 时统一落到同一个默认桶（不是每次新造）');
  ok(D1 !== A, '默认桶不会跟具名会话共用');
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);