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
  t.ok('① 标记里是 .state 短路径', /整份 \.state[\\/]slim/.test(a), a.slice(-120));
  t.ok('① 活指针要告诉「要原文用 read_file 读它」', a.includes('要原文用 read_file 读它'));
}

/* ══ ② 活指针不许被误杀：原文还在时再瘦一遍，路径得留着 ══ */
{
  const { msgs } = buildCase('t2');
  CC.slimHistory(msgs, { sessionId: 't2', keepTail: 4 });
  const after1 = argsOf(msgs);
  CC.slimHistory(msgs, { sessionId: 't2', keepTail: 4 });
  const after2 = argsOf(msgs);
  t.ok('② 原文还在时，第二次瘦身不重复压（幂等）', after1 === after2,
    after1.length + ' → ' + after2.length);
  t.ok('② 活指针没被误清成「已清空」', !after2.includes('已清空'), after2.slice(-90));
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

t.done();
