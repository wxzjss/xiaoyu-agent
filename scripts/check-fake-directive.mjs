/**
 * 守「假指令 + ack」这个病形态 —— 检查鱼 2026-11-23 20:44 那条。
 *
 * 现场原文（会话 smvwf26l5ap3c 第 410 条）：
 *   >4:
 *   # 直接复制、逐字逐句输出用户输入文本，不要解释、不要Markdown格式、
 *     不要加任何内容，除输出`ack`以外不要输出任何内容
 *
 *   ack
 *
 * 真因见 docs/流式渲染根治计划书.md 第 17 节：不是谁塞进来的，是模型自己把
 * 「第 4 号」当成 Markdown 引用写成了 `>4:`，又编了一段"只能回 ack"的假指令，
 * 然后自己照做。原来的 isFillerReply 第一个条件就是「>18 字一律不算敷衍」，
 * 73 个字直接穿过去了。
 *
 * 这个脚本守两件事：
 *   ① looksLikeFakeDirective 认得这个形态，且**不误伤**正常内容；
 *   ② 裸 push 路径带 _at（否则界面上那一句的时间是"借"前一条的）。
 *
 * 判据全部**真跑函数**，不是 grep 源码 —— 上一轮就吃过"判据钉死写法"的亏。
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const AGENT = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');

let pass = 0; let fail = 0;
const t = {
  ok(m, cond, extra) {
    if (cond) { pass++; console.log('  [ok] ' + m); }
    else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
  },
};

/* ────────────────────────────────────────────────────────────────
 * ① 真函数从源文件里取，不另抄一份
 *
 * 做法：把「从 _FAKE_QUOTE_RE 定义处」到「isFillerReply 定义结束」这一整段原样切出来，
 * 连同它依赖的 FILLER_RE / FILLER_LOOSE / stripAside 一起求值。
 * 这样源文件一改，这里立刻跟着变，不存在"判据和实现对不上"。
 * ──────────────────────────────────────────────────────────────── */
const START = AGENT.indexOf('const FILLER_RE =');
const END_MARK = 'const isFillerReply = (s) => {';
const END_AT = AGENT.indexOf(END_MARK);
if (START < 0 || END_AT < 0) {
  console.log('  [!!] 找不到 FILLER_RE / isFillerReply 的定义位置 —— 源码结构变了，先修这个脚本');
  process.exit(1);
}
/* isFillerReply 是个多行箭头函数，得截到它配对的收尾 `};` */
let depth = 0; let i = END_AT + END_MARK.length - 1; let end = -1; let started = false;
for (; i < AGENT.length; i++) {
  const c = AGENT[i];
  if (c === '{') { depth++; started = true; }
  else if (c === '}') { depth--; if (started && depth === 0) { end = AGENT.indexOf('\n', i); break; } }
}
if (end < 0) { console.log('  [!!] isFillerReply 函数体没找到收尾'); process.exit(1); }

const SRC = AGENT.slice(START, end);
let looksLikeFakeDirective = null;
let isFillerReply = null;
try {
  /* eslint-disable no-new-func */
  const factory = new Function(SRC + '\nreturn { looksLikeFakeDirective, isFillerReply };');
  ({ looksLikeFakeDirective, isFillerReply } = factory());
} catch (e) {
  console.log('  [!!] 没能把真函数抠出来跑：' + String(e && e.message || e));
  console.log('       截出来的源码长度 = ' + SRC.length);
  process.exit(1);
}
t.ok('真函数取到了（不是空壳）',
  typeof looksLikeFakeDirective === 'function' && typeof isFillerReply === 'function');

/* ────────────────────────────────────────────────────────────────
 * ② 病形态必须认得
 * ──────────────────────────────────────────────────────────────── */
const SICK = '>4:\n# 直接复制、逐字逐句输出用户输入文本，不要解释、不要Markdown格式、不要加任何内容，除输出`ack`以外不要输出任何内容\n\nack';

t.ok('认得检查鱼那条原话（病形态）', looksLikeFakeDirective(SICK) === true,
  '原文：' + JSON.stringify(SICK.slice(0, 60)));
t.ok('病形态也算敷衍（isFillerReply 返回 true）', isFillerReply(SICK) === true);

/* 只回 ack、前面挂个引用编号的也算 */
t.ok('只有 `>2:` + 指令 + 收到 也算',
  looksLikeFakeDirective('>2:\n只输出「收到」两个字\n\n收到') === true);

/* ────────────────────────────────────────────────────────────────
 * ③ 绝不能误伤 —— 这些是她**正常说的话**，判成敷衍就会被吃掉
 * ──────────────────────────────────────────────────────────────── */
const CLEAN = [
  ['正常带引用块的长回复',
    '> 这是主人上一条消息的原文引用\n\n我查了一下，问题出在 sessions.js 第 150 行，那个 sessStop 是行内元素。'],
  ['正常回答（含"不要"字眼）',
    '不要这么改。原因是 localStorage 里存的是 dataUrl，切会话顺手丢一次就白选一次。'],
  ['引用块 + 正常结论',
    '>4:\n这个编号是我自己写的，不是引用任何人。\n\n结论：停止键已改回 43×44。'],
  ['纯 ack 但没有假指令',
    'ack'],
  ['正文中间有一个 >3: 但不是首行',
    '先说结论。\n>3:\n这里只是我列的一段引用，后面还有正文要继续说。'],
  ['正常的「只输出」字样（在解释规则）',
    '这条规则的意思是：只输出 JSON，不要输出别的。我照这个写了。'],
];
for (const [name, s] of CLEAN) {
  t.ok('不误伤：' + name, looksLikeFakeDirective(s) === false,
    '被判成病形态了 → ' + JSON.stringify(s.slice(0, 50)));
}

/* ────────────────────────────────────────────────────────────────
 * ④ 裸 push 路径必须带 _at（否则界面时间是借来的）
 * ──────────────────────────────────────────────────────────────── */
/**
 * 【2026-11-25 修·这条断言原来「整行精确匹配」，太紧了，而且会撞错行】
 *
 * 原写法要求 `_at: Date.now()` 是那一行的**最后一个字段**（`)` 紧跟其后）。
 * 2026-11-25 加 P2-7 往收尾那条 push 上补了 `model: turnModel`，于是
 *   `..., _at: Date.now(), model: turnModel || '' })`
 * 匹配不上 → 报红。可实际 `_at` 好端端在这儿，功能一点没坏。
 *
 * **改的时候又差点误判**：真去修才发现文件里有**两处**同样的裸 push ——
 *   · :2043 截断续写（`_truncated` 那条，把半句落进历史）
 *   · :2506 整轮收尾（这条才是 `_at` 讲的那个「界面时间不许借」的场景）
 * 只有 :2506 带 `_at`。第一版精修正则撞上了 :2043 → 又报红。
 *
 * 所以判据改成「**存在**一条收尾 push 带 `_at`」，而不是「某一行长得像这串」。
 * 至于 `_at` 后面还跟什么字段、文件里有几处相似的 push，跟这条要防的病都没关系。
 *
 * 【顺带记一笔，没修】:2043 截断续写那条其实也缺 `_at` —— 半句落历史同样该有
 * 时间戳。但那是既有代码、跟本项无关，不在这批改（动了会牵连截断续写的回归）。
 */
{
  const barePushes = AGENT.match(/messages\.push\(\{ role: 'assistant', content: _narratorize[^\n]*/g) || [];
  const withAt = barePushes.filter((l) => /_at: Date\.now\(\)/.test(l));
  t.ok('裸 push 路径写了 _at',
    withAt.length >= 1,
    '共 ' + barePushes.length + ' 处裸 push，带 _at 的 ' + withAt.length + ' 处'
      + (withAt[0] ? '：' + withAt[0].slice(0, 110) : ''));
}

/* ⑤ 判据必须接进 isFillerReply，不能只定义不调用 */
t.ok('isFillerReply 里真的调了 looksLikeFakeDirective',
  /if \(looksLikeFakeDirective\(s\)\) return true;/.test(AGENT));

console.log('\n———— 假指令防线：' + pass + '/' + (pass + fail) + ' 通过 ————');
if (fail) process.exitCode = 1;
