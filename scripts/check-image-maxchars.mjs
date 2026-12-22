/**
 * 门禁：本轮图片的「超大图落盘」阈值必须真的可能触发。
 *
 * ══ 【2026-12-03 立·防线形同虚设】══
 *
 * 现场：`stripImages` 对「本轮（最后一条 user 起往后）」的新图用
 *     slimImages(m, sessionId, { maxChars: 4000000 })
 * 语义是「小于 4M 字符的原样留着给模型看，超了才落盘」。
 *
 * 问题不是数字大小，而是**这个数在物理上不可能达到**：
 *   · 窗口 CONTEXT_LIMIT = 131072 token
 *   · base64 约 3.5 字符/token
 *   · 4,000,000 字符 ≈ 1,142,857 token ≈ 窗口的 8.7 倍
 * 一条消息只要能进上下文，它就永远小于 4M 字符。于是这个阈值**从未触发过一次**，
 * 而注释里承诺的「主人贴几 MB 的照片就落盘，我照样能用 read_file 打开看」是空的。
 *
 * 实测（2026-12-03，全库 51 个会话）：
 *   · 含 base64 图的会话 3 个、图 4 张、合计 1,591,724 字符 ≈ 455k token
 *   · **4/4 全部因为「≤4M」被放行**
 *   · 最大一张 1,043,638 字符 ≈ 298,182 token = 窗口的 227%
 *     → smwk93jgsai69 那个会话压 3 轮仍是 604% 占比，就是这一张图
 *
 * 危害不是「多花点钱」，是**单条消息就超窗口、必然被上游 400**：
 * 这个会话一旦续跑，第一句话就发不出去。
 *
 * 判据（守语义，不守字面）：
 *   ① 阈值必须落在「窗口装得下」的范围内 —— 换算成 token 后不得超过窗口；
 *   ② 不许写死一个孤立的大数字而没有换算注释（防止后人再抄一个 4M）；
 *   ③ 反向自证：拿 4,000,000 去跑判据必须判红。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'D:/小鱼Agent';
const SRC = join(ROOT, 'src', 'compact-core.mjs');
const raw = readFileSync(SRC, 'utf8');

let pass = 0, fail = 0;
const ok = (cond, msg, detail) => {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (detail ? '\n      ' + detail : '')); }
};

/** 抹掉注释（MEMORY 第 16 条：先删块注释、再逐行剥行注释，不碰字符串）。 */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let mode = 'code'; // code | line | block | sq | dq | tpl
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (mode === 'code') {
      if (c === '/' && d === '/') { mode = 'line'; i += 2; continue; }
      if (c === '/' && d === '*') { mode = 'block'; i += 2; continue; }
      if (c === '\'') { mode = 'sq'; out += c; i++; continue; }
      if (c === '"') { mode = 'dq'; out += c; i++; continue; }
      if (c === '`') { mode = 'tpl'; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (mode === 'line') { if (c === '\n') { mode = 'code'; out += c; } i++; continue; }
    if (mode === 'block') { if (c === '*' && d === '/') { mode = 'code'; i += 2; } else i++; continue; }
    if (mode === 'sq') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '\'') mode = 'code'; out += c; i++; continue; }
    if (mode === 'dq') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '"') mode = 'code'; out += c; i++; continue; }
    if (mode === 'tpl') { if (c === '\\') { out += c + d; i += 2; continue; } if (c === '`') mode = 'code'; out += c; i++; continue; }
  }
  return out;
}

const code = stripComments(raw);

console.log('═══ 图片落盘阈值门禁 ═══\n');

// ① 找到「本轮图片」那个阈值：可能是裸数字，也可能是由窗口反算出来的变量。
//   【守语义不守字面·MEMORY 第 11 条】第一版只认 `maxChars: 数字`，
//   修成「由 CONTEXT_LIMIT 反算的变量」之后反而判红 —— 门禁把正确修法拦死了。
//   现在两种都认，并且**优先信任算式**：看到 CONTEXT_LIMIT * 比例 * 3.5 就算它自己交代清楚了。
const mNum = /maxChars\s*:\s*([0-9_]+)/.exec(code);
const mExpr = /const\s+(\w+)\s*=\s*Math\.round\(\s*[^;]*CONTEXT_LIMIT[^;]*\)/.exec(code);
const usesVar = mExpr ? new RegExp('maxChars\\s*:\\s*' + mExpr[1]).test(code) : false;

ok(!!mNum || (!!mExpr && usesVar),
  '① 找得到「本轮图片」那条 maxChars 阈值（裸数字 或 由窗口反算的变量）',
  '既没有 `maxChars: 数字`，也没有「由 CONTEXT_LIMIT 反算后被 maxChars 使用」—— 结构变了，需人工复核');

// 阈值换算成字符数：算式优先（算式自己就是判据，见 ②'）
let threshold = 0;
let fromFormula = false;
if (mExpr && usesVar) {
  const exprSrc = mExpr[0];
  const ratio = Number((/(?:CONTEXT_LIMIT[^?]*?\*|\)\s*\*\s*)([0-9.]+)/.exec(exprSrc) || [])[1]);
  const limit = 131072;
  const perTok = /3\.5/.test(exprSrc) ? 3.5 : 1;
  threshold = Math.round(limit * (ratio || 1) * perTok);
  fromFormula = true;
  console.log('     阈值来自算式：CONTEXT_LIMIT(' + limit + ') × ' + (ratio || 1) + ' × ' + perTok + ' = ' + threshold + ' 字符');
} else if (mNum) {
  threshold = Number(mNum[1].replace(/_/g, ''));
  console.log('     阈值来自裸数字：maxChars =', threshold);
}

// ② 换算成 token，必须装得进窗口
const CHARS_PER_TOKEN = 3.5;          // 保守估计（base64 文本约 3~4）
const CONTEXT_LIMIT = 131072;         // .env
const thresholdTokens = threshold / CHARS_PER_TOKEN;
console.log(`     换算 ≈ ${Math.round(thresholdTokens).toLocaleString()} token，窗口 ${CONTEXT_LIMIT} token`);
ok(
  thresholdTokens <= CONTEXT_LIMIT,
  `② 阈值换算后必须装得进窗口（≤ ${CONTEXT_LIMIT} token）`,
  `当前 ${Math.round(thresholdTokens).toLocaleString()} token = 窗口的 ${(thresholdTokens / CONTEXT_LIMIT).toFixed(1)} 倍 —— `
  + '这个数物理上达不到，阈值等同于「永不落盘」'
);

// ②' 要是它本来就是「由窗口反算」的，再钉一条：比例本身必须是**看得懂的小数**
//     （防止有人把比例写成 8.7 —— 那等于又把 4M 换个马甲抄回来）
if (fromFormula) {
  const ratioInSrc = Number((/CONTEXT_LIMIT[^;]*?\*\s*([0-9.]+)/.exec(mExpr[0]) || [])[1] || 0);
  ok(ratioInSrc > 0 && ratioInSrc <= 1,
    "②' 反算用的比例必须是 (0, 1] 之间的份数（表示「占窗口多少」）",
    '比例 = ' + ratioInSrc + ' —— 超过 1 说明这张图注定比整个窗口还大，阈值就是空转');
}

// ③ 不许是无注释的裸大数：阈值附近必须有**针对这个数字本身**的换算
//   【自抓假绿】第一版判据是 /token|窗口|换算/ 命中就算过 —— 而缺陷态那段注释里
//   恰好写着「撑爆窗口」，于是断言在真缺陷上绿了。MEMORY 第 16 条：
//   断言里出现某个标记，要假设内容可能是「解释别的标记的代码」。
//   改法：要求**同一个注释块里同时出现数值和 token 字样**，光提「窗口」不算。
const lines = raw.split('\n');
const hitLine = lines.findIndex((l) => /maxChars\s*:/.test(l) && !/^\s*[/*]/.test(l));
const near = hitLine >= 0 ? lines.slice(Math.max(0, hitLine - 30), hitLine + 8).join('\n') : '';
const hasNumericConversion = /[0-9][0-9,_]*\s*(?:字符|chars?).{0,20}(?:≈|约|=|->|→).{0,20}token/i.test(near)
  || /token.{0,20}(?:≈|约|=|->|→).{0,20}[0-9][0-9,_]*\s*(?:字符|chars?)/i.test(near)
  || /CONTEXT_LIMIT\s*\/\s*[0-9]/.test(near);
ok(
  hasNumericConversion,
  '③ 阈值附近必须给出「这个数值 ↔ token」的具体换算（不是泛泛提窗口）',
  '附近 30 行没有「N 字符 ≈ N token」这类具体换算 —— 下一个人只会照着一个看不懂的数字抄'
);

// ④ 反向自证：4,000,000 必须被判红
const check = (v) => (v / CHARS_PER_TOKEN) <= CONTEXT_LIMIT;
ok(!check(4000000), '④ 反向自证：4,000,000 必须判红（缺陷态能被抓到）');
ok(check(200000), '⑤ 反向自证：200,000 必须判绿（修好后不许误报）');

console.log(`\n═══ ${pass} 过 / ${fail} 不过 ═══`);
process.exit(fail ? 1 : 0);