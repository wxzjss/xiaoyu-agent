#!/usr/bin/env node
/**
 * 压缩 · 有顺序的步骤文档不许被「按行等距抽样」抽成残句
 *
 * 起因（2026-11-28 严检发现的真 bug）：
 *   `use_skill` 读进来的技能正文，结构上「行多 + 行短 + 不缩进 + 行尾不带结构符」，
 *   和列表型搜索结果一模一样 → 走 clipLinesEvenly 按行抽样。
 *   但技能正文是**有顺序的步骤**，抽掉「第二步」等于毁掉整份手艺。
 *
 * 实测（真实技能 coding-discipline，5858 字 / 169 行，走真实 slimHistory）：
 *   修前 近档：603 字，7 个章节标题 1/7 保住，代码围栏 0/2（配不成对）
 *   修后 近档：453 字，掐头保尾 + 明说「中间省略 5518 字」+ 指针可取回原文
 *
 * 判据为什么这么写：认错方向要偏向「不动它」。
 *   把列表误判成文档 → 退回掐头保尾（老行为，能读，只丢中间）
 *   把文档误判成列表 → 抽出残句（难读，且**看起来像读过**）后者危害大得多。
 *
 * 【本门禁只钉两件事】
 *   ① 步骤文档不许被按行抽样（必须有「中间省略」或指针，不许出现「等距保留」）
 *   ② 真列表必须照旧按行抽样（不许被新判据挡成掐头保尾）
 * 不钉字数 —— 字数会随阈值浮动，钉了就成假红。
 */
import { pathToFileURL } from 'node:url';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/* ── 隔离：绝不碰真实数据目录 ─────────────────────────────── */
const ISO = mkdtempSync(join(tmpdir(), 'xy-ordoc-'));
process.env.MINI_AGENT_DATA = ISO;

const t = { pass: 0, fail: 0, msgs: [] };
const ok = (cond, name, extra) => {
  if (cond) { t.pass++; t.msgs.push('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { t.fail++; t.msgs.push('  ✗ ' + name + (extra ? '  ' + extra : '')); }
};
const group = (n) => t.msgs.push('\n── ' + n + ' ──');

const CC = await import(pathToFileURL('D:/小鱼Agent/src/compact-core.mjs').href);

/** 造一段会话，把待测内容放在「近档」—— 必须在 keepTail 豁免区**之前**
 *  （keepFrom = length - keepN，keepN = min(14, floor(length*0.3))）。
 *  放错位置会导致「没压」，于是「没被按行抽样」变成假绿 —— 反向验证抓到过一次。 */
function buildNear(content, N = 40) {
  const msgs = [];
  for (let i = 0; i < N; i++) {
    msgs.push({ role: 'user', content: 'x' });
    msgs.push({ role: 'assistant', content: 'y', tool_calls: [{ id: 'c' + i, type: 'function', function: { name: 'read_file', arguments: '{"path":"a"}' } }] });
    msgs.push({ role: 'tool', tool_call_id: 'c' + i, content: 'z'.repeat(500) });
  }
  /* 插在前段：留足尾巴给豁免区。老档/近档的分界是 head + span*0.4，
   * 这里取「紧挨豁免区之前」= 近档。 */
  const pos = Math.max(1, msgs.length - 14 - 8);
  msgs.splice(pos, 0, {
    role: 'assistant', content: '',
    tool_calls: [{ id: 'sc', type: 'function', function: { name: 'use_skill', arguments: '{"name":"x"}' } }],
  });
  msgs.splice(pos + 1, 0, { role: 'tool', tool_call_id: 'sc', content: content });
  return msgs;
}

const runNear = (content, sid, minLen = 300) => {
  const msgs = buildNear(content);
  const idx = msgs.findIndex((m) => m.role === 'tool' && m.content.length === content.length);
  if (idx < 0) return null;
  CC.slimHistory(msgs, { sessionId: sid, keepTail: 14 });
  return msgs[idx].content;
};

/* ══ ① 真实技能正文 ══ */
group('① 真实技能正文（有章节标题的步骤文档）');
/* 【2026-12-27】原样本 coding-discipline 按主人要求已从看手艺删掉，换成 before-claiming-done。 */
const realPath = 'D:/小鱼Agent/skills/before-claiming-done/SKILL.md';
ok(existsSync(realPath), '① 找得到真实技能做样本', realPath);
if (existsSync(realPath)) {
  const raw = readFileSync(realPath, 'utf8');
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
  const heads = [...body.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim());
  ok(heads.length >= 3, '① 样本本身有多个章节标题', heads.length + ' 个');

  const after = runNear(body, 'ordoc-real');
  ok(!/等距保留了/.test(after), '① ★有章节标题的文档不许被按行抽样', after.length + ' 字');
  /* 抽成残句的典型症状：围栏不成对 */
  const fences = (after.match(/^```/gm) || []).length;
  ok(fences % 2 === 0, '① 代码围栏必须成对（奇数=抽碎了代码块）', fences + ' 个');

  /* 关键：她必须知道「这只是摘要、原文在哪」 */
  ok(/中间省略|仅留指针|要原文用 read_file/.test(after),
    '① ★必须明确告诉她这份被压过、原文在哪', '');
}

/* ══ ② 只有标题、没有别的结构 ══ */
group('② 光靠「≥2 个 Markdown 标题」也要挡住');
/**
 * 【样本必须超过 700 字 —— 这是量出来的门槛，不是猜的】
 * 压缩链路里真正的分叉在这里：
 *   budget = max(200, 400*2) - 标记(~100) ≈ 700
 *   正文 <= budget → 走 clipMiddle(头240, 尾100)，压完约 470 字；
 *     此时若原文 < ~570，铁闸判「压完更长」→ 干脆不压（这是对的，见 MEMORY 第 11 条）
 *   正文 > budget → 才进 clipLinesEvenly 按行抽样
 * 也就是说：**没有 700 字以上的样本，根本测不到按行抽样这条分支**，
 * 「没被按行抽样」就恒成立 —— 那断言是假绿。反向验证抓到过一次。
 */
const longDoc = [
  '# 标题一', '这句话是一整段的说明文字，讲清楚为什么要这么干，以及不这么干会付出什么代价，代价具体体现在哪里。',
  '## 步骤一', '第一步：先停下来，别继续改。', '第一步的后半句解释，也写得长一点点，好让它超出近档门槛，光靠一句是说不清的。',
  '## 步骤二', '第二步：把试过的全列出来。', '写下来才能看见它们共用的假设，光在心里过一遍是看不见的，因为心里的东西会自动自洽。',
  '## 步骤三', '第三步：用最便宜的办法验它。', '不要直接改代码，先用一行命令打那个假设，打掉了再动手，打不掉说明假设找错了。',
  '## 步骤四', '第四步：验完再动手。', '知道该改哪了，改一处就够，不用满地图找我到底动了哪里，改多了会把现场弄更乱。',
  '## 步骤五', '第五步：记下来。', '写进本子里，下次不用重新想一遍，这一步最容易被跳过，然后半年后再踩同一个坑。',
  '## 步骤六', '第六步：交回去。', '把验过的结论一起交回去，别只说改好了，要说验过了什么、怎么验的、还剩什么没验。',
  '## 步骤七', '第七步：复盘。', '这一次踩的坑，下一次会不会再踩？会，就写进规矩里；不会，就说清楚为什么不会。',
  '## 步骤八', '第八步：收尾。', '把临时文件清掉，把不该留的日志删掉，别给下一个人留垃圾，也别给自己留隐患。',
  '## 步骤九', '第九步：看一遍。', '把改过的东西从外面再看一遍，站在不懂的人的角度看，看得懂才算写清楚了。',
  '## 步骤十', '第十步：结束。', '到这里才算做完，中间任何一步跳了，都不算做完，只是看着像做完了而已，而看着像做完是最危险的状态。',
  '## 步骤十一', '第十一步：留个记号。', '在改动的地方留一句注释，说明为什么这么改，半年后回来的那个人（很可能就是你自己）会感谢现在的你，而不是把它当成一段莫名其妙的代码删掉。',
].join('\n');
const a2 = runNear(longDoc, 'ordoc-heads');
ok(a2 !== null && a2.length < longDoc.length, '② ★样本确实被压过（否则下面那条是假绿）',
  longDoc.length + ' → ' + (a2 ? a2.length : '?') + ' 字');
ok(!/等距保留了/.test(a2 || ''), '② ★标题型文档不许被按行抽样', (a2 || '').length + ' 字');

/* ══ ③ 行长方差判据（没有标题，但句子长短参差） ══ */
group('③ 没有标题、但行长短参差的说明文');
const varied = [
  '先说结论：这件事不能这么干。',
  '原因是它会牵动五个文件，而收益只有一个几乎无人使用的边缘场景，投入产出比完全不成立，硬做就是给以后的自己挖坑。',
  '换句话说：',
  '成本远大于收益。',
  '我们把这几条按顺序过一遍：第一，改哪个文件；第二，谁在引用它；第三，改了之后哪些测试会挂；第四，有没有更简单的绕法；第五，改完之后谁来验；第六，验不过怎么办。',
  '第一，改哪个文件。',
  '第二，谁在引用它。',
  '第三，改了之后哪些测试会挂。',
  '第四，有没有更简单的绕法。',
  '第五，改完之后谁来验。',
  '第六，验不过怎么办。',
  '这六条过完了，再决定要不要动手。',
  '顺序不能跳：跳了第二条，你会在第三条上发现有别的地方也在用同一个东西，前面做的全白做，还得回滚。',
  '所以先把引用查清楚。',
  '查引用用 search_files，别用眼睛扫。',
  '眼睛扫会漏，漏了就会在运行时炸。',
  '运行时炸的代价比多查一次大得多。',
  '多查一次最多花十秒。',
  '所以别省这十秒。',
  '这条说完。',
  '最后再强调一遍：先把引用查清楚，再动手，这个顺序不能反过来，反过来的代价是回滚。',
  '回滚的代价是前面所有的工作都白做，而且回滚过程中还可能引入新的问题。',
  '所以顺序比速度重要。',
  '这句话值两百字。',
  '就这样。',
  '真的就这样了。',
  '再补一句：别急。',
  '急了就会跳步骤。',
  '跳了步骤就要重来。',
].join('\n');
const a3 = runNear(varied, 'ordoc-varied');
ok(a3 !== null && a3.length < varied.length, '③ ★样本确实被压过（否则下面那条是假绿）',
  varied.length + ' → ' + (a3 ? a3.length : '?') + ' 字');
ok(!/等距保留了/.test(a3 || ''), '③ ★行长短参差的说明文不许被按行抽样', (a3 || '').length + ' 字');

/* ══ ④ 反向：真列表必须照旧按行抽样 ══ */
group('④ 反向·真正的列表必须照旧按行抽样（这条防我改过头）');
const dirList = Array.from({ length: 60 }, (_, i) =>
  (i % 3 === 0 ? '[D] ' : '[F] ') + 'item-' + String(i).padStart(3, '0') + '-some-file-name.txt').join('\n');
const a4 = runNear(dirList, 'ordoc-list');
ok(/等距保留了/.test(a4), '④ ★纯目录清单必须仍然按行抽样', a4.length + ' 字');

/* ══ ⑤ 反向：源码仍走掐头保尾（原有行为不许变） ══ */
group('⑤ 反向·源码仍然走掐头保尾');
const src = readFileSync('D:/小鱼Agent/src/compact-core.mjs', 'utf8');
const a5 = runNear(src, 'ordoc-src');
ok(!/等距保留了/.test(a5), '⑤ ★源码不许被按行抽样', a5.length + ' 字');

/* ══ ⑥ 反向：这次改动不许删任何东西 ══ */
group('⑥ 改动只增不减');
const nowSrc = readFileSync('D:/小鱼Agent/src/compact-core.mjs', 'utf8');
ok(/function looksOrderedDoc/.test(nowSrc), '⑥ 新判据函数在');
ok(/if \(looksOrderedDoc\(lines, str\)\) return \{ text: '', dropped: 0 \}/.test(nowSrc),
  '⑥ 新判据确实接进了 clipLinesEvenly');
ok(/function clipLinesEvenly/.test(nowSrc), '⑥ 原来的抽样函数还在');

try { rmSync(ISO, { recursive: true, force: true }); } catch {}
try { if (existsSync(ISO)) rmSync(ISO, { recursive: true, force: true }); } catch {}

console.log(t.msgs.join('\n'));
console.log('\n────────────────────────────────────');
console.log((t.fail === 0 ? '✔ ' : '✘ ') + '压缩 / 步骤文档不许被抽成残句：' + t.pass + '/' + (t.pass + t.fail) + (t.fail ? '  有失败' : ' 全过'));
process.exit(t.fail ? 1 : 0);