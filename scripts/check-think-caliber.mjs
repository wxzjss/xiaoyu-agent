/**
 * 思考链归属：口径收敛后的守门（2026-11-29）
 *
 * ══ 为什么要有这个文件 ══
 *
 * 主人为「思考链放哪儿」先后下过三条互相相反的话，任务清单里到现在还挂着
 * #253 / #254 / #255 三条互相矛盾的待办，谁读到哪条就照哪条改，改回来又改过去：
 *
 *   ① 2026-11-28「思考链不放在柜子里」    → 思考独立成条、不参与柜子
 *   ② 2026-11-28「柜子按思考链切分成多个」 → 一段思考一个柜子
 *   ③ 2026-11-27「把思考链消息改回柜子里」 → **最终口径**，①② 作废
 *
 * 代码早就按 ③ 收敛了（check-tool-hub-leak 第 34 行那段注释写着「整条翻转」），
 * 但注释里还留着 ① 的残留（items.js 里一度写着「reasoning 一律留空」，
 * 而代码实际传的是有值的 `_attachReasoning`）—— 这种「注释和代码说反话」
 * 最坑：下一个人照着注释改，不会报错，只会悄悄丢内容。
 *
 * 所以这个文件钉的是**最终形态**，一条一条都对得上现在真实的代码：
 *
 *   A. 柜子收 tool + think（一段活一个柜子）
 *   B. 思考只出一个地方、绝不重复（有正文 → 气泡；没正文 → 独立条）
 *   C. 有正文的 85% 缺口补丁不许被「收进柜子」这件事连坐删掉
 *   D. 注释里不许再出现「一律留空 / 只保留独立条目」这种和代码相反的旧口径
 *
 * 【必须先把注释剥掉再断言】
 * 这个文件里好几条判据的原文都会出现在注释里（比如上面 A 那行 if 条件）。
 * 直接在整份源码上 grep 会把注释判成真代码 —— 第 17 条规矩的老坑。
 * 剥注释用 esbuild 真解析，不用手写状态机（items.js 里正则字面量太多，手写的会跑偏）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('ui / 思考链归属（收敛口径）');
const ROOT = process.cwd();
const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/**
 * 【为什么还要归一化引号】
 * esbuild transform 会把单引号统一成双引号。判据里写的是 `'tool'`，
 * 剥完直接匹配就全红 —— 而且红得像「think 又被拿出柜子了」，极具误导性。
 * 只做结构匹配，把双引号折成单引号不影响任何判断。
 */
async function stripComments(src, loader = 'jsx') {
  const esbuild = await import('esbuild');
  const r = await esbuild.transform(src, { loader, legalComments: 'none', minify: false, target: 'es2022' });
  return r.code.replace(/"/g, "'");
}

const ITEMS_RAW = rd('src-ui/items.js');
const LOGVIEW_RAW = rd('src-ui/LogView.jsx');
const TOOLCARD_RAW = rd('src-ui/ToolCard.jsx');
const BUBBLE_RAW = rd('src-ui/AssistantBubble.jsx');

const ITEMS = await stripComments(ITEMS_RAW, 'js');
const LOGVIEW = await stripComments(LOGVIEW_RAW);
const TOOLCARD = await stripComments(TOOLCARD_RAW);
const BUBBLE = await stripComments(BUBBLE_RAW);

console.log('\n一、柜子收 tool + think（口径 A）');
/* 【判据盯行为，不盯写法】柜子的入口条件是 `tool || think`。
 * 换成分支写法（先判 think 再判 tool）也算对 —— 所以这里认「两者在同一个条件里」。 */
t.ok('toRows 的柜子入口同时收 tool 和 think',
  /it\.kind === 'tool'\s*\|\|\s*it\.kind === 'think'/.test(LOGVIEW),
  /it\.kind === 'tool'\s*\|\|\s*it\.kind === 'think'/.test(LOGVIEW) ? '' : 'think 又被拿出柜子了');
/* 反证：别把整段删了却因为正则宽松而通过 */
t.ok('反证：toRows 里确实有 tool/think 要收（不是空转）',
  /kind === 'tool'/.test(LOGVIEW) && /kind === 'think'/.test(LOGVIEW));
/* 11-16 那个报障：按 think 的 turn 标签切柜子 → 一柜一张卡。不许回来。 */
t.ok('不按 think 的 turn 标签切柜子（11-16 那个报障不许回来）',
  !/if\s*\(\s*it\.kind === 'think'[^)]*\)\s*\{[^}]*run\s*=\s*null/.test(LOGVIEW)
  && !/if\s*\(\s*tag\s*!==\s*[^)]*think[^)]*\)\s*run\s*=\s*null/.test(LOGVIEW));

console.log('\n二、思考只出一个地方，绝不重复（口径 B）');
/* 这是整条口径里最容易改坏的一行。两种改法都不报错：改成 '' 会丢内容，
 * 去掉 `!_attachReasoning` 判空会挂两份。 */
t.ok('有正文才把思考挂给气泡（_attachReasoning 判空的那一行还在）',
  /const _attachReasoning = hasText\([A-Za-z_$][\w$]*\) \? reasoning : ''/.test(ITEMS),
  /const _attachReasoning = hasText\([A-Za-z_$][\w$]*\) \? reasoning : ''/.test(ITEMS) ? '' : '_attachReasoning 那行被改了 —— 思考会丢或会重复');
t.ok('独立思考条只在「没挂给气泡」时才出（不重复的保证）',
  /if \(hasText\(reasoning\) && !_attachReasoning\)/.test(ITEMS));
t.ok('两个 assistant 分支都传 _attachReasoning（不是写死空串）',
  (ITEMS.match(/reasoning: _attachReasoning/g) || []).length === 2,
  '实际出现 ' + (ITEMS.match(/reasoning: _attachReasoning/g) || []).length + ' 次');
/* 气泡那一侧得有消费点，否则挂上去也没人画 */
t.ok('气泡侧真的把 reasoning 画出来（不是挂上去没人用）',
  /String\(it\.reasoning \|\| ''\)/.test(BUBBLE) && /reasoningToggle/.test(BUBBLE));

console.log('\n三、没正文的轮次（真实 85%）不许被连坐删掉');
/* 实测：61 个会话 13735 条消息，有思考的 assistant 2938 条里 2498 条是
 * 「有工具、有思考、没正文」。这堆全靠「独立 think 条目」活着。
 * 只要有人为了「思考全收进柜子」把独立条删掉，这一大半整块消失。 */
t.ok('独立 think 条目还在（85% 的思考全指着它）',
  /kind: 'think'/.test(ITEMS));
t.ok('历史侧的独立思考条 key 用 -th 后缀（跟工具 -tl / 文件 -f 不撞）',
  /kind: 'think', key: key \+ '-th'/.test(ITEMS));
/* 死代码：attachThink 曾经是个什么也不做的恒等函数（三支都是 kept.push(...seg)），
 * 2026-11-29 删掉了。它回来就意味着有人又把决策藏进了一个不决策的函数里。 */
t.ok('恒等函数 attachThink 已删（决策不藏在恒等函数里）',
  !/const attachThink = /.test(ITEMS) && !/attachThink\(/.test(ITEMS));

console.log('\n四、注释不许再留和代码相反的旧口径');
/* 这一条是这次的真收获：代码是对的，注释是反的，而且反得不容易发现 ——
 * 因为断言只查代码，注释写什么都照样绿。下面只查**注释里**的说法。 */
{
  const contradicts = [];
  /* ① 「reasoning 一律留空」 —— 代码是有值的 */
  if (/reasoning` 字段一律留空/.test(ITEMS_RAW) && /reasoning: _attachReasoning/.test(ITEMS)) {
    contradicts.push('items.js 还写着「reasoning 一律留空」，但代码传的是有值的 _attachReasoning');
  }
  /* ② 「思考链不放在柜子里」当**现行口径**写 —— 它已经作废 */
  if (/现行口径.*思考链不放在柜子里|思考链不放在柜子里.*现行/.test(ITEMS_RAW)) {
    contradicts.push('items.js 把已作废的口径当现行写的');
  }
  t.ok('没有「注释说反话」的残留（注释和代码口径一致）', contradicts.length === 0,
    contradicts.join('；'));
}

console.log('\n五、最终口径在代码里能读出来（不是只在任务清单里）');
/* 收敛口径的意义是「下一个人读到能明白」。没有这条，注释被清空也照样绿，
 * 但下一个人又得从头考古。所以要求代码里确实写着三条的来龙去脉。 */
{
  const hasHistory = /2026-11-28/.test(ITEMS_RAW) && /2026-11-27/.test(ITEMS_RAW);
  const hasFinal = /最终口径/.test(ITEMS_RAW);
  t.ok('代码里写清了「哪条是最终口径」（后人不至于再翻一遍）', hasFinal && hasHistory,
    (hasFinal && hasHistory) ? '' : '注释里没有「最终口径」这段来龙去脉');
}

t.done();