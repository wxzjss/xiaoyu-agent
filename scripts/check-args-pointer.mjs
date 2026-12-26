#!/usr/bin/env node
/**
 * tool_calls 的参数残骸：指针死了必须被清掉。
 *
 * 【为什么要有这个 —— 2026-11-28 严检抓到】
 *
 * `slimHistory` 有三条瘦身路径：
 *   ① 工具结果正文（tool）
 *   ② assistant 长正文
 *   ③ **tool_calls 的 arguments**（一条 write_file 的参数能有几万字）
 *
 * ①② 走 `slimNote()`，那里做对了三件事：短路径 + `existsSync` + 三态措辞
 * （指针有效 / 原文已回收 / 存盘失败）。第 ③ 条**自己拼字符串**，三件事一件都没做。
 *
 * 结果实测出来两个真缺陷：
 *   · 标记里写的是**绝对路径**（`C:\Users\<本机用户名>\AppData\...`），
 *     把本机盘符用户名带进上下文，换台机器照着读必然读不到；
 *   · **不检查文件还在不在** —— slim 目录是滚动回收的，原文被 pruneSlimDir
 *     删掉之后，标记照旧写着「整份 xxx，要原文用 read_file 读它」→ 假指针。
 *
 * 而且第 ③ 条**根本没有死指针清理这条路**（`includes(SLIM_MARK)` 就直接 continue），
 * 所以那些假指针会永远留在历史里。
 *
 * 修的过程中又挖出第三层：`slimLevelOf` 判「标记贴在末尾」要求前面以**真换行**收尾，
 * 可 `f.arguments` 里装的是 JSON 源码，换行被转义成字面 `\n`（码点 92,110）。
 * 于是参数残骸连「自己是残骸」都判不出来 → `isDeadPointer` 第一行就 return false
 * → 死指针清理永远轮不到它。**这一层不修，前两层修了也白修。**
 *
 * 这个门禁钉的就是这三层，而且全部用**真跑**（真瘦身、真删文件），不 grep 源码。
 */
import './_isolate-env.mjs';
import { writeFileSync, rmSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const CC = await import('../src/compact-core.mjs');
const t = makeChecker('压缩 / 参数残骸的指针');

const DATA = process.env.MINI_AGENT_DATA;
console.log('  隔离数据目录：' + DATA);

/** 造一条会话：一条超长 args 的 assistant + 一堆填充，保证它落在「老档」 */
function buildCase(sid, contentLen = 20000) {
  const big = JSON.stringify({ path: 'a.txt', content: 'X'.repeat(contentLen) });
  const msgs = [
    { role: 'user', content: '写个文件' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: big } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ];
  for (let i = 0; i < 30; i++) {
    msgs.push({ role: 'user', content: 'u' + i });
    msgs.push({ role: 'assistant', content: 'a' + i });
  }
  return { msgs, origLen: big.length };
}

const argsOf = (msgs) => msgs[1].tool_calls[0].function.arguments;

/** 把某个会话的 slim 原文全删掉（模拟 pruneSlimDir 回收） */
function wipeSlim(sid) {
  const dir = join(DATA, '.state', 'slim', sid);
  let n = 0;
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) { try { rmSync(join(dir, f), { force: true }); n++; } catch {} }
  }
  return n;
}

/* ══ ① 瘦身之后，标记必须是短路径，不许带本机盘符/用户名 ══ */
{
  const { msgs, origLen } = buildCase('t1');
  CC.slimHistory(msgs, { sessionId: 't1', keepTail: 4 });
  const a = argsOf(msgs);
  t.ok('① 参数真的被瘦过了（不然下面全是假绿）', a.length < origLen / 2, origLen + ' → ' + a.length);
  t.ok('① 标记里不出现绝对路径（不许把本机盘符用户名写进上下文）',
    !/[A-Za-z]:[\\/]/.test(a), a.slice(-120));
  /* 【2026-12-27 改】措辞从「整份 x，要原文用 read_file 读它」改成「存于 x」——
   * 理由见 compact-core 的 slimNote：占位行写着「去读它」等于每压一次就发张
   * 「请回来重读」的请柬（实测一个 9000 字文件被连续读 12 次，一个字都没改）。
   * 路径必须还在（排查要用），但不配动词。 */
  t.ok('① 标记里是 .state 短路径', /(?:整份|存于) \.state[\\/]slim/.test(a), a.slice(-120));
  t.ok('① 不再写「要原文用 read_file 读它」（不许邀请重读）',
    !a.includes('要原文用 read_file 读它'), a.slice(-140));
}

/* ══ ② 活指针不许被误杀：原文还在时，路径和原始大小都得留着 ══ */
{
  /**
   * ══ 【2026-12-03 改·「第二次必须一模一样」这条期望本身是错的】══
   *
   * 原来这条断言是 `after1 === after2`（严格幂等）。它在 2026-11-28 是对的：
   * 那时参数分支的语义是「压过一次就永久定型」，第二次当然该一动不动。
   *
   * 但 2026-12-03 把那个语义改掉了 —— 参数分支跟正文对齐，
   * **老档活指针要降到 2 档（只留指针）**。实测：
   *   第 1 次 20029 → 433（1 档：抽样正文 + 标记）
   *   第 2 次 433 → 99（2 档：只留一句指针）   ← 这是**新语义要的**，不是退化
   *   第 3 次 99 → 99（稳定，不再动）
   *
   * 所以真正的幂等判据不是「第二次等于第一次」，而是
   * **「降到底之后不再变」** —— 从第 2 次起必须稳定。
   * 断言钉的应该是这条不变量，而不是一个会随档位设计变化的中间态。
   *
   * 同时**必须补一条**：降档后报的「参数原文 N 字」得是**原始 20029**，
   * 不能是上一版残骸的 433。第一版真报了 433（差 46 倍），
   * 就是把「残骸大小」当成「原始大小」—— MEMORY 第 22 轮那条规矩第三次复发。
   */
  const { msgs } = buildCase('t2');
  CC.slimHistory(msgs, { sessionId: 't2', keepTail: 4 });
  const after1 = argsOf(msgs);
  CC.slimHistory(msgs, { sessionId: 't2', keepTail: 4 });
  const after2 = argsOf(msgs);
  CC.slimHistory(msgs, { sessionId: 't2', keepTail: 4 });
  const after3 = argsOf(msgs);

  t.ok('② 降到底之后不再变（真正的幂等：第 2 次起稳定）', after2 === after3,
    after1.length + ' → ' + after2.length + ' → ' + after3.length);
  t.ok('② 老档活指针确实降到 2 档（只留一句指针，正文不再占地方）',
    after2.length < after1.length && /仅留指针|已清空/.test(after2),
    after1.length + ' → ' + after2.length);
  t.ok('② 活指针没被误清成「已清空」（原文还在，不许说已回收）',
    !after2.includes('已清空'), after2.slice(-90));
  t.ok('② 指针指向的那份原文路径还在标记里（降档不许把指针丢了）',
    /(?:整份|存于) \.state[\\/]slim/.test(after2), after2.slice(-120));
  t.ok('② 降档后报的是**原始**参数大小 20029，不是上一版残骸的 433',
    /参数原文 20029 字/.test(after2) && !/参数原文 433 字/.test(after2),
    (after2.match(/参数原文\s*\d+\s*字/) || ['(没有这句)'])[0]);
}

/* ══ ③ 指针死了必须被清掉（这是本轮的核心）══ */
{
  const { msgs, origLen } = buildCase('t3');
  CC.slimHistory(msgs, { sessionId: 't3', keepTail: 4 });
  const alive = argsOf(msgs);
  const wiped = wipeSlim('t3');
  t.ok('③ 确实删掉了原文（不然测不到死指针）', wiped > 0, wiped + ' 个文件');

  /* 再瘦一遍 —— 此时指针已经指不到东西了 */
  CC.slimHistory(msgs, { sessionId: 't3', keepTail: 4 });
  const dead = argsOf(msgs);
  t.ok('③ 死指针被压掉了（不再写着那个已不存在的路径）',
    !dead.includes('.state/slim'), '活着时 ' + alive.length + ' → 死后 ' + dead.length);
  t.ok('③ 明确说「原文已回收」，不能含糊', dead.includes('原文已回收'), dead.slice(-90));
  t.ok('③ 报的是**原始参数**大小，不是上次残骸的大小',
    new RegExp('参数原文\\s+' + origLen + '\\s*字').test(dead),
    '期望 ' + origLen + '，实际：' + dead.slice(-90));
  t.ok('③ 压完确实更短了', dead.length < alive.length, alive.length + ' → ' + dead.length);
}

/* ══ ④ 「标记前面是字面 \n 而不是真换行」这个坑必须被钉住 ══
 *
 * 参数是 JSON 源码，换行被转义成两字节 `\` + `n`。slimLevelOf 如果只认真换行，
 * 参数残骸就永远判不成残骸 —— 上面 ③ 会整个失效（第一版就是这样，测出来是红线）。 */
{
  const { msgs } = buildCase('t4');
  CC.slimHistory(msgs, { sessionId: 't4', keepTail: 4 });
  const a = argsOf(msgs);
  const at = a.indexOf('[已瘦身');
  const before = at > 0 ? a.slice(Math.max(0, at - 4), at) : '';
  const codes = Array.from(before).map((c) => c.charCodeAt(0));
  t.ok('④ 本用例确实是「字面 \\n」形态（92,110），不是真换行',
    codes.length >= 2 && codes[codes.length - 2] === 92 && codes[codes.length - 1] === 110,
    '码点 ' + codes.join(','));
  /* 关键断言：这种形态必须能被认出是残骸（否则 ③ 的清理走不到） */
  const wiped = wipeSlim('t4');
  CC.slimHistory(msgs, { sessionId: 't4', keepTail: 4 });
  t.ok('④ 字面 \\n 形态的残骸也能被识别并清理', wiped > 0 && !argsOf(msgs).includes('.state/slim'),
    '清理后：' + argsOf(msgs).slice(-70));
}

/* ══ ⑤ 反向：正文那条路不许被这次改动影响 ══ */
{
  const body = 'Y'.repeat(20000);
  const msgs = [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: body },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  CC.slimHistory(msgs, { sessionId: 't5', keepTail: 4 });
  const s = msgs[1].content;
  t.ok('⑤ 工具结果正文照旧被瘦身', s.length < body.length / 2, body.length + ' → ' + s.length);
  /* 样本放在 30 条之后 = **老档**，走的是 2 档「仅留指针」。
   * 断言只要「标记是标准三态之一」，别钉具体哪一档 —— 钉具体档位就变成
   * 钉跟本用例无关的数字（MEMORY 第 18 条）。 */
  t.ok('⑤ 正文的标记是标准形态（原文/仅留指针/已清空 之一）',
    /\[已瘦身·(?:(?:参数)?原文|仅留指针|已清空) \d+ 字/.test(s), s.slice(-110));
  /* 2 档是「整条就是那一句标记」，压根没有「前面」。只在 1 档时才该有内容 + 真换行。
   * 上一版无条件要求「前面以真换行结尾」，把 2 档判红了 —— 又是我钉错了方向。 */
  const isLvl2 = s.includes('仅留指针') || s.includes('已清空');
  if (isLvl2) {
    t.ok('⑤ 2 档就是那一句标记（没有多余额外正文）', s.trim().startsWith('[已瘦身'), s.slice(0, 40));
  } else {
    t.ok('⑤ 正文的标记前面是真换行（这条路没被我改坏）',
      s.slice(0, s.indexOf('[已瘦身')).endsWith('\n'));
  }
}

/* ══ ⑥ 源码里的字面量不许被当成残骸（第 17 条那个老坑） ══ */
{
  const selfSrc = [
    'const SLIM_MARK = "[已瘦身";',
    'if (s.includes("[已瘦身")) return 0;',
  ].join('\n');
  const msgs = [
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"x"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: selfSrc },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  CC.slimHistory(msgs, { sessionId: 't6', keepTail: 4 });
  t.ok('⑥ 读自己源码不会被当成残骸砍成一句话',
    msgs[1].content.length > 40 && !msgs[1].content.includes('已清空'),
    msgs[1].content.length + ' 字');
}

/* ══ ⑦ 清扫器必须也扫参数（slimHistory 之外的第二条路）══
 *
 * 现场：`sweepDeadPointers` 原来只扫 `m.content`，`tool_calls` 的参数一个字不看。
 * 后果：slimHistory 那条路修好了只解决「以后新产生的」，**历史里存量的参数死指针
 * 一份都没人管** —— 它们不进任何闸门、不占压缩配额，静静躺着骗下一个读它的「我」。
 * 这一组**故意不调 slimHistory**，只调清扫器：那才是历史上那些残骸走的路。 */
{
  const { msgs, origLen } = buildCase('t7');
  CC.slimHistory(msgs, { sessionId: 't7', keepTail: 4 });
  const alive = argsOf(msgs);
  /* 先钉死前提：样本真的是带标记的残骸，且真的是活指针 —— 否则下面全是假绿 */
  t.ok('⑦ 前置：样本是带标记的参数残骸', alive.includes('[已瘦身') && alive.length < origLen / 2,
    origLen + ' → ' + alive.length);
  t.ok('⑦ 前置：此刻指针还活着（不许拿死指针测清扫）',
    !alive.includes('原文已回收') && alive.includes('.state/slim'));

  const wiped = wipeSlim('t7');
  t.ok('⑦ 前置：原文确实被回收了', wiped > 0, wiped + ' 个文件');

  /* 只调清扫器，不调 slimHistory */
  const r = CC.sweepDeadPointers(msgs, { sessionId: 't7' });
  const dead = argsOf(msgs);
  t.ok('⑦ 清扫器扫到了参数残骸（scanned > 0 —— 说明它真在看 tool_calls）',
    r.scanned > 0, 'scanned=' + r.scanned);
  t.ok('⑦ 参数里的死指针被擦掉了（不再写着那个已不存在的路径）',
    !dead.includes('.state/slim'), alive.length + ' → ' + dead.length);
  t.ok('⑦ 擦完明确说「原文已回收」', dead.includes('原文已回收'), dead.slice(-70));
  t.ok('⑦ 报的是**原始参数**大小，不是残骸大小',
    new RegExp('参数原文\\s+' + origLen + '\\s*字').test(dead),
    '期望 ' + origLen + '，实际：' + dead.slice(-70));
  t.ok('⑦ 确实更短了', dead.length < alive.length, alive.length + ' → ' + dead.length);

  /* 幂等：连跑三遍，第二、三遍不许再动 */
  const r2 = CC.sweepDeadPointers(msgs, { sessionId: 't7' });
  const r3 = CC.sweepDeadPointers(msgs, { sessionId: 't7' });
  t.ok('⑦ 幂等：第二遍之后不再重复擦', argsOf(msgs) === dead && r2.cleaned === 0 && r3.cleaned === 0,
    'cleaned=' + r2.cleaned + '/' + r3.cleaned);
}

/* ══ ⑧ 参数里出现 `[已瘦身` 字面量，不许被当成「已经瘦过」 ══
 *
 * 上一版判据是 `f.arguments.includes(SLIM_MARK)` —— 只要参数里出现这四个字，
 * 就直接 continue，**一个字都不压**。MEMORY 第 17 条的同一个坑，这是第五次。
 *
 * 实测：把 `compact-core.mjs` 自己的源码当 write_file 参数（53444 字，
 * 通篇是 SLIM_MARK 的注释和字符串常量）→ 瘦身后仍然是 53444 字。
 * 这不是极端个例：改压缩系统的代码、改计划书、改这个门禁，**通篇都是这个字面量**，
 * 而这恰好是最该被瘦身的那种长参数。 */
{
  const src = 'export function slimNote(){ const SLIM_MARK = "[已瘦身"; if (s.includes("[已瘦身")) {} }\n'.repeat(600);
  const big = JSON.stringify({ path: 'src/compact-core.mjs', content: src });
  const msgs = [
    { role: 'user', content: '改一下压缩' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'write_file', arguments: big } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  t.ok('⑧ 前置：样本参数里确实含 [已瘦身 字面量', big.includes('[已瘦身'), '（否则这个用例什么都没测）');
  CC.slimHistory(msgs, { sessionId: 't8', keepTail: 4 });
  const after = argsOf(msgs);
  t.ok('⑧ 含字面量的参数照样被瘦身（不许因为字面量就跳过）',
    after.length < big.length / 2, big.length + ' → ' + after.length);
  t.ok('⑧ 瘦完是标准残骸形态', /\[已瘦身·参数原文 \d+ 字/.test(after), after.slice(-80));
}

/* ══ ⑨ 瘦完必须还是**合法 JSON**（这条最要命：坏了会话永久 400）══
 *
 * `slimArgsKeepingJson` 名字里写着 keepingJson，可上一版的兜底分支是
 * `clipMiddle(orig) + mark` —— 对整段 JSON 源码做字符串截断再拼标记，
 * **必然产出非法 JSON**。而触发条件「没命中 BIG_ARG_KEYS」覆盖了绝大多数真实工具：
 *   · run_command → command（不在名单里）
 *   · plan        → steps（数组，walk 只递归对象，压根不走数组）
 *
 * 实测（66 个真实会话、6980 条参数，瘦身前逐条 JSON.parse 对比）：
 * **937 条本来合法的参数被改成非法，0 条被改好。**
 * 这跟 llm.mjs 里「撕断的 arguments 会让整个会话永久 400」是同一个病 ——
 * 我以为早修了，其实只是把触发面从「所有参数」缩小到「不命中白名单的参数」。
 *
 * 所以这一组**逐个工具名铺开测**，不许只测 write_file（content 恰好在名单里，
 * 只测它永远测不出这个洞）。 */
{
  const longCmd = 'cd D:\\x; Select-String -Path a.html -Pattern \'y\' | ForEach-Object { $_.Line }\n'.repeat(80);
  const cases = [
    /* 键不在 BIG_ARG_KEYS 里 —— 上一版必挂 */
    ['run_command', JSON.stringify({ command: longCmd })],
    /* 数组承载内容 —— 上一版的 walk 根本不进数组 */
    ['plan', JSON.stringify({ action: 'create', goal: 'g', steps: Array.from({ length: 60 }, (_, i) => '步骤 ' + i + ' ' + 'X'.repeat(60)) })],
    /* 嵌套数组里的对象 */
    ['edit_file', JSON.stringify({ path: 'a.js', edits: Array.from({ length: 40 }, (_, i) => ({ old_string: 'a' + i + 'X'.repeat(80), new_string: 'b' + i })) })],
    /* 命中白名单的老路径，不许被这次改动搞坏 */
    ['write_file', JSON.stringify({ path: 'a.txt', content: 'Y'.repeat(20000) })],
  ];
  for (const [name, big] of cases) {
    const msgs = [
      { role: 'user', content: '干活' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: big } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'ok' },
    ];
    for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
    CC.slimHistory(msgs, { sessionId: 't9-' + name, keepTail: 4 });
    const after = msgs[1].tool_calls[0].function.arguments;
    let legal = true;
    try { JSON.parse(after); } catch { legal = false; }
    t.ok('⑨ ' + name + ' 瘦完仍是合法 JSON', legal, big.length + ' → ' + after.length + (legal ? '' : ' ← 非法！'));
    t.ok('⑨ ' + name + ' 确实被压短了（没压的话上一行是假绿）', after.length < big.length,
      big.length + ' → ' + after.length);
  }
}

/* ══ ⑩ 铁闸：不许压完反而变长（MEMORY 第 11 条，这里又中了一次）══
 *
 * 标记本身就一百多字（短路径 + 「要原文用 read_file 读它」），
 * 近档 keepHead 是 `SLIM_ARGS_NEAR - 400 = 100`，头尾加起来还没标记长。
 * 实测：**241 字压成 331 字、200 字压成 290 字** —— 压缩做负功。
 *
 * 这一组专门拿「刚好过门槛一点」的参数测，那是负功最容易发生的地带。 */
{
  const sizes = [151, 200, 241, 300, 420, 499];
  let grew = 0;
  for (const n of sizes) {
    const big = JSON.stringify({ command: 'C'.repeat(n) });
    const msgs = [
      { role: 'user', content: '跑' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'run_command', arguments: big } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'ok' },
    ];
    for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
    CC.slimHistory(msgs, { sessionId: 't10-' + n, keepTail: 4 });
    const after = msgs[1].tool_calls[0].function.arguments;
    if (after.length > big.length) { grew += 1; t.ok('⑩ ' + n + ' 字参数压完不许变长', false, big.length + ' → ' + after.length); }
    /* 不动也要合法 —— 「原样留着」必须是完好的原文，不能是半截 */
    let legal = true;
    try { JSON.parse(after); } catch { legal = false; }
    t.ok('⑩ ' + n + ' 字参数处理完仍合法', legal, after.length + ' 字');
  }
  t.ok('⑩ 边界地带一条都没膨账', grew === 0, '膨胀 ' + grew + ' 条 / 共 ' + sizes.length + ' 条');
}

/* ══ ⑪ 真·压不动的参数，兜底不许破坏 JSON ══
 *
 * 上一组 ⑨ 只覆盖了「有东西可截」的情况，于是 `touched === 0` 那条兜底
 * 哪怕退化成 `clipMiddle(orig) + mark` 也照样全绿 —— **反向验证把它抓出来了**。
 *
 * 【2026-11-28 换样本·原来的样本已经「压得动」了】
 * 原来这里用的是 120 个键、每个 54 字的宽对象。后来补了宽对象兜底（见 ⑯），
 * 这类参数现在**能被正当压掉**，于是「原样留着」这条断言的前提消失了
 * —— 那一版跑出来是红的，但红得对：断言的前提过时了，不是代码坏了。
 *
 * 换成真正压不动的形状：**键少、值短、总长刚过门槛**。
 * 这种没有任何一个可截点，正确行为就是原样不动。 */
{
  const wide = JSON.stringify(Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => ['k' + i, 'v' + i + 'x'.repeat(20)]),
  ));
  const msgs = [
    { role: 'user', content: '配一下' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'configure', arguments: wide } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  CC.slimHistory(msgs, { sessionId: 't11', keepTail: 4 });
  const after = msgs[1].tool_calls[0].function.arguments;
  let legal = true;
  try { JSON.parse(after); } catch { legal = false; }
  t.ok('⑪ 前置：这条参数确实没有可截的长字段（否则测不到兜底）',
    !Object.values(JSON.parse(wide)).some((v) => v.length > 500), '最长的字段 ' + Math.max(...Object.values(JSON.parse(wide)).map((v) => v.length)) + ' 字');
  t.ok('⑪ 压不动的参数兜底后仍是合法 JSON', legal, wide.length + ' → ' + after.length + (legal ? '' : ' ← 半截 JSON！'));
  t.ok('⑪ 压不动就原样留着，不许硬砍', after === wide, wide.length + ' → ' + after.length);
}

/* ══ ⑫ 「已清空」这条路必须产出**合法 JSON** ══
 *
 * 上一版两处（slimHistory 与 sweepDeadPointers）写的都是裸标记：
 *     f.arguments = '[已瘦身·已清空 参数原文 N 字，原文已回收]'
 * ——以 `[` 开头、没闭合的裸文本，JSON.parse 必挂。
 * 于是「清理死指针」这件事本身在制造新的坏参数：实测清扫器处理 1614 条，
 * 清扫后仍非法 **1282 条**（比清扫前 1279 还多 3 条）。
 * 更讽刺的是 llm.mjs 出门前会把所有非法参数无差别换成同一句占位 ——
 * 我费劲写进去的「原文 N 字 / 已回收」，**模型一个字都看不到**。
 */
{
  const { msgs, origLen } = buildCase('t12');
  CC.slimHistory(msgs, { sessionId: 't12', keepTail: 4 });
  const wiped = wipeSlim('t12');
  t.ok('⑫ 前置：原文已回收', wiped > 0, wiped + ' 个文件');
  CC.slimHistory(msgs, { sessionId: 't12', keepTail: 4 });
  const after = argsOf(msgs);
  let legal = true;
  try { JSON.parse(after); } catch { legal = false; }
  t.ok('⑫ 死指针压成「已清空」之后仍是合法 JSON', legal, after.length + ' 字：' + after);
  t.ok('⑫ 那句话没丢（模型得能读到「原文已回收」这个事实）',
    after.includes('原文已回收'), after.slice(0, 120));
  t.ok('⑫ 报的仍是原始参数大小，不是残骸大小',
    new RegExp('参数原文\\s*' + origLen + '\\s*字').test(after), '期望 ' + origLen);

  /* 清扫器那条路也要验 —— 同一个病在两处 */
  const { msgs: m2 } = buildCase('t12b');
  CC.slimHistory(m2, { sessionId: 't12b', keepTail: 4 });
  wipeSlim('t12b');
  CC.sweepDeadPointers(m2, { sessionId: 't12b' });
  const viaSweep = argsOf(m2);
  let legal2 = true;
  try { JSON.parse(viaSweep); } catch { legal2 = false; }
  t.ok('⑫ 清扫器那条路产出也必须是合法 JSON', legal2, viaSweep.length + ' 字：' + viaSweep);
}

/* ══ ⑬ 存量旧格式残骸必须能被认出来（`·原文 参数原文 N 字`）══
 *
 * 真实数据里 1279 条非法参数残骸，标记长这样：
 *     [已瘦身·原文 参数原文 4987 字，整份在 C:\...\1343-args-....txt]
 * 两个「原文」叠在一起，是旧版模板拼出来的。而 SLIM_RE 当时只认 `·原文 N 字`，
 * 中间多一层「参数原文」就匹配不上 → slimLevelOf 返回 0 → 既不降档也不清死指针，
 * 这批残骸在历史里躺了一个多月没人管。
 *
 * 教训：**正则只认自己这一版写出来的格式，就是旧数据永远清不掉的根因。** */
{
  const BT = String.fromCharCode(92);
  const oldFormArg = '[已瘦身·原文 参数原文 4987 字，整份在 C:' + BT + 'Users' + BT + 'x' + BT + 'a.txt]';
  const oldFormBody = '[已瘦身·原文 4987 字，整份在 C:' + BT + 'Users' + BT + 'x' + BT + 'a.txt]';
  const newForm = '[已瘦身·参数原文 4987 字，整份 .state/slim/x/a.txt]';
  t.ok('⑬ 旧格式「·原文 参数原文 N 字」认得出来',
    CC.__slimPolicy.levelOf(oldFormArg) > 0, oldFormArg.slice(0, 40));
  t.ok('⑬ 旧格式正文版本也认得出来',
    CC.__slimPolicy.levelOf(oldFormBody) > 0, oldFormBody.slice(0, 40));
  t.ok('⑬ 新格式仍然认得出来（没被改坏）',
    CC.__slimPolicy.levelOf(newForm) > 0, newForm.slice(0, 40));
  t.ok('⑬ 源码里的字面量仍然不认（第 17 条那个坑不许复发）',
    CC.__slimPolicy.levelOf('const SLIM_MARK = "[已瘦身"; // 提到 [已瘦身') === 0);
}

/* ══ ⑭ 出口兜底不许撒谎：原文还在就必须说出真路径 ══
 *
 * `llm.mjs` 的 `normalizeToolPairing` 会把所有非法 arguments 换成一句占位。
 * 上一版写死了「原文已不可用」—— 可实测存量 1279 条非法残骸里
 * **1227 条的原文好端端躺在盘上**（老版本撕断 JSON 时留下的，指针完好，
 * read_file 一下就能拿回来）。对着这种说「已不可用」，就是 MEMORY 第 16 条
 * 假指针倒过来犯：**能读的说读不到**，下一个「我」只能重跑工具。
 *
 * 这一组造两种场景，两句话各归各位：
 *   · 原文还在 → 占位里必须出现**那条真实路径**，且路径 existsSync 为真；
 *   · 原文已删 → 才许说「不可用」。 */
{
  const LLM = await import('../src/llm.mjs');

  /* 场景 A：原文还在 */
  const { msgs } = buildCase('t14');
  CC.slimHistory(msgs, { sessionId: 't14', keepTail: 4 });
  /* 把参数弄成非法（模拟老版本撕断），但保留瘦身标记与指针 */
  const broken = argsOf(msgs).slice(0, -3);
  msgs[1].tool_calls[0].function.arguments = broken;
  const preP = CC.__slimPolicy.pointerPath(broken);
  t.ok('⑭ 前置：原文文件确实还在盘上（不然测不到「说真话」）',
    !!(preP && existsSync(preP)), String(preP));
  const outA = LLM.normalizeToolPairing(JSON.parse(JSON.stringify(msgs)));
  const noteA = (() => {
    const m = outA.find((x) => x && Array.isArray(x.tool_calls));
    try { return JSON.parse(m.tool_calls[0].function.arguments)._note || ''; } catch { return ''; }
  })();
  t.ok('⑭ 原文还在时，占位里写出了那条真实路径', !!preP && noteA.includes(preP), noteA.slice(0, 130));
  t.ok('⑭ 并且没有撒谎说「已不可用」', !noteA.includes('原文已不可用'), noteA.slice(0, 130));

  /* 场景 B：原文已删 —— 这时才该说不可用 */
  const { msgs: m2 } = buildCase('t14b');
  CC.slimHistory(m2, { sessionId: 't14b', keepTail: 4 });
  const brokenB = argsOf(m2).slice(0, -3);
  m2[1].tool_calls[0].function.arguments = brokenB;
  wipeSlim('t14b');
  const outB = LLM.normalizeToolPairing(JSON.parse(JSON.stringify(m2)));
  const noteB = (() => {
    const m = outB.find((x) => x && Array.isArray(x.tool_calls));
    try { return JSON.parse(m.tool_calls[0].function.arguments)._note || ''; } catch { return ''; }
  })();
  t.ok('⑭ 原文确实没了时才说「已不可用」', noteB.includes('原文已不可用'), noteB.slice(0, 130));

  /* 出口出来的东西一律合法 —— 这是这条兜底存在的全部意义 */
  for (const [tag, out] of [['A', outA], ['B', outB]]) {
    let bad = 0;
    for (const m of out) {
      if (!m || !Array.isArray(m.tool_calls)) continue;
      for (const tc of m.tool_calls) {
        const fn = tc && tc.function;
        if (!fn || typeof fn.arguments !== 'string') continue;
        try { JSON.parse(fn.arguments); } catch { bad += 1; }
      }
    }
    t.ok('⑭ 场景' + tag + ' 出门后参数全部合法', bad === 0, bad + ' 条非法');
  }

  /* 不许改内存里的历史（llm.mjs 那段「差点把历史改坏」的教训） */
  const { msgs: m3 } = buildCase('t14c');
  CC.slimHistory(m3, { sessionId: 't14c', keepTail: 4 });
  m3[1].tool_calls[0].function.arguments = argsOf(m3).slice(0, -3);
  const snapshot = JSON.stringify(m3);
  LLM.normalizeToolPairing(m3);
  t.ok('⑭ 出口兜底没改内存里的历史（只动发出去那一份）', JSON.stringify(m3) === snapshot);
}

/* ══ ⑮ 深嵌套参数必须也能压（固定深度上限 6 会整条放过）══
 *
 * 边界严检实测发现的：`depth > 6` 就放弃 → 一层套一层的参数（12 层里塞 30000 字）
 * **一个字都没压**，30074 字原样留在上下文。
 * 这类参数不是特例，工具参数天然爱嵌套：`edits[].old_string`、`steps[].files[]`、
 * MCP 的 `params.args`。原来的判据等于对它们完全不设防。
 *
 * 修法用**节点预算**代替固定层数：深层但窄的照样走到底，宽又深的才停。 */
{
  const deep = { a: { b: { c: { d: { e: { f: { g: { h: { i: { j: { k: { l: 'X'.repeat(30000) } } } } } } } } } } } };
  const orig = JSON.stringify(deep);
  const msgs = [
    { role: 'user', content: '嵌套' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'mcp_args', arguments: orig } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  CC.slimHistory(msgs, { sessionId: 't15', keepTail: 4 });
  const after = argsOf(msgs);
  let legal = true;
  try { JSON.parse(after); } catch { legal = false; }
  t.ok('⑮ 前置：样本确实有 10 层以上嵌套', orig.length > 30000, orig.length + ' 字');
  t.ok('⑮ 深嵌套参数被压下来了（固定深度上限 6 会整条放过）',
    after.length < orig.length / 3, orig.length + ' → ' + after.length);
  t.ok('⑮ 压完仍是合法 JSON', legal, after.length + ' 字');
}

/* ══ ⑯ 「宽」对象必须也能压（5000 个中等长度值，每个都够不到单字段门槛）══
 *
 * 边界严检的第二轮发现：兜底只处理「宽数组」，**完全没管宽对象**。
 * 实测：5000 键 / 227781 字、800 键 / 247891 字，**一个字都没压**。
 * 原因是每个值几十到几百字，够不到 `minLen`（head+tail+40），
 * 单个字段截不了；而几百个加起来就是几十万字。
 *
 * 宽是**大参数最常见的形态**（配置对象、批量 map、MCP 的 params），
 * 不管它等于对这整类不设防。修法：键数 > 12 且都是标量时，
 * 留前 10 个、其余折成一句 _note（仍是合法 JSON 对象）。 */
{
  const wide = {};
  for (let i = 0; i < 5000; i += 1) wide['k' + i] = 'v' + i + 'x'.repeat(30);
  const orig = JSON.stringify(wide);
  const msgs = [
    { role: 'user', content: '配置' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'configure', arguments: orig } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ];
  for (let i = 0; i < 30; i++) { msgs.push({ role: 'user', content: 'u' + i }); msgs.push({ role: 'assistant', content: 'a' + i }); }
  CC.slimHistory(msgs, { sessionId: 't16', keepTail: 4 });
  const after = argsOf(msgs);
  let legal = true;
  try { JSON.parse(after); } catch { legal = false; }
  t.ok('⑯ 前置：样本确实是「宽对象」（5000 键，每个值都够不到单字段门槛）',
    Object.keys(wide).length === 5000 && orig.length > 200000, orig.length + ' 字');
  t.ok('⑯ 宽对象被压下来了（兜底只管宽数组时它一个字都不压）',
    after.length < orig.length / 10, orig.length + ' → ' + after.length);
  t.ok('⑯ 压完仍是合法 JSON 对象', legal, after.length + ' 字');
  t.ok('⑯ 留下的部分仍然可读（不是整个掏空）',
    after.length > 100 && after.includes('k0'), after.slice(0, 100));
}

t.done();
