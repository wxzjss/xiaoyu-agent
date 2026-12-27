#!/usr/bin/env node
/**
 * check-tool-out-budget.mjs — 【工具输出不许把上下文顶爆】
 *
 * 【2026-11-17 主人查上下文时揪出来的】
 * 拿桌面「小鱼的上下文.txt」跟真实生成的提示词逐段比，翻出两个洞：
 *
 *   ① `clipToolResult` 第一句 `if (typeof out !== 'string') return r;`
 *      —— 只有字符串过闸门，**对象型返回整段放行**。
 *      实测代价：查勾鱼会话里她为查「文件为什么没收到」，写脚本把整份会话
 *      dump 进工具结果，一条返回 364904 字符（会话全文才 416198，占 88%），
 *      当场顶到保命线，那一轮被掐断，她只来得及甩出半句旁白。
 *
 *   ② 单条闸只管单条（8000 字），**整轮没有总预算**。
 *      一轮调 30 个工具、每条都合规，加起来 24 万字，闸门一次都不响。
 *
 * 这个哨兵钉四件事：
 *   ① 对象型返回也会被截（不再「非字符串一律放行」）；
 *   ② 对象带 text 时**只换 text，images 等字段原样保住**
 *      （video/screen 那套靠 output.images 拼多模态，压成字符串图就没了）；
 *   ③ 没 text 的对象先序列化再截；
 *   ④ 整轮有累计预算（TOOL_OUT_TURN_BUDGET），超了就压后续结果。
 */
import fs from 'node:fs';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('tool / 输出预算闸');
const tools = fs.readFileSync('src/tools.mjs', 'utf8');
const agent = fs.readFileSync('src/agent.mjs', 'utf8');

/* 只看真代码，注释里写旧写法不算违规（注释要留着讲历史） */
const stripComments = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^\s*\/\/.*$/gm, ' ');
const toolsCode = stripComments(tools);
const agentCode = stripComments(agent);

/* ── ① clipToolResult 的判据 ── */
const at = toolsCode.indexOf('async function clipToolResult');
const fnEnd = toolsCode.indexOf('\n}', at);
const clipBody = at >= 0 ? toolsCode.slice(at, fnEnd) : '';

t.ok('找得到 clipToolResult', clipBody.length > 300);
t.ok('不再有「非字符串一律放行」', !/if \(typeof out !== 'string'\) return r;/.test(clipBody));
t.ok('有 typeof out.text 的对象分支', /typeof out\.text === 'string'/.test(clipBody));
t.ok('对象分支只换 text、不动别的字段',
  /Object\.assign\(\{\}, out, \{ text: clipped \}\)/.test(clipBody));
t.ok('没 text 的对象先序列化再截', /JSON\.stringify\(out\)/.test(clipBody));
t.ok('null / 空值安全放行', /if \(out == null\) return r;/.test(clipBody));

/* ── ② 整轮累计预算 ── */
/**
 * 【2026-11-30 改·别锁死变量名】
 *
 * 原来这四条都是按 `_turnToolChars` 这个**字面名字**写的正则。
 * 2026-11-30 把三个「本轮计数器」从模块级改成了按会话分桶
 * （`turnStateOf(sessionId).turnChars`，理由见 agent.mjs 里 TURN_STATE 那段），
 * 名字一变，这五条**当场全红 —— 而产品其实变得更对了**。
 *
 * 门禁锁死变量名 = 门禁在拦真修复（第 24 轮 `check-plan-doing` 同形）。
 * 现在改成守**语义**：
 *   · 有一个明确的整轮预算阈值；
 *   · 工具字数被累加进某个「本轮计数」；
 *   · 超阈值时确实调用了 squeezeToolContent。
 * 「按会话隔离」这件事由 check-turn-budget-isolation 专门守，不在这把门禁里重复。
 */
t.ok('有整轮预算常量', /TOOL_OUT_TURN_BUDGET\s*=\s*\d+/.test(agentCode));
t.ok('有「本轮工具字数」的累计点', /(turnChars|_turnToolChars)\s*\+=\s*_len/.test(agentCode));
t.ok('有压缩函数 squeezeToolContent', /function squeezeToolContent/.test(agentCode));
t.ok('工具结果入 messages 前过了预算闸',
  /(turnChars|_turnToolChars)\s*\+=\s*_len/.test(agentCode) && /squeezeToolContent\(toolContent/.test(agentCode));

/* 图片是「看见」的唯一通道，压文字可以，压图不行 */
t.ok('整轮预算压数组时图片原样保住',
  /const keep = content\.filter\(\(p\) => p && p\.type !== 'text'\)/.test(agentCode)
  && /\[{ type: 'text', text: out }, \.\.\.keep\]/.test(agentCode));

/* 【2026-12-26 加·裙摆鱼死循环】预算闸压完不许教模型「分段重读」。
 * 旧提示语写着「要看全文就单独再调一次这个工具、或者用 read_file 分段读」，
 * 模型照做 → 每轮 read_file 十几次 → 又撞预算闸，循环 714 次只读。 */
t.ok('预算闸不再教「再调一次 / 分段读」', !/分段读|单独再调一次/.test(agentCode));
t.ok('预算闸明说「别为了补这段再读一遍」', /不要为了补这段把同一份东西再读一遍/.test(agentCode));
/* 【1.1.33 加·同一病根的另一半】tools.mjs 的截断提示、read-track.mjs 的恢复提示
 * 也还写着「分段读」，一样会把模型推进「一直读文件、不动手」的循环。 */
const readTrackCode = stripComments(fs.readFileSync('src/read-track.mjs', 'utf8'));
t.ok('clipToolResult 的截断提示不再教「分段读」', !/分段读/.test(clipBody));
t.ok('read-track 的恢复提示不再教「分段读」', !/分段读/.test(readTrackCode));
/* 【1.1.33 加·「一直读文件不动手」的电脑版真因】
 * read_file 默认一次给 200000 字 → clipToolResult 再砍成头 1200+尾 900 →
 * 截断说明叫模型去「分段读 dump 文件」→ 读了又被砍 → 死循环。
 * 现在 read_file 自己按页返回（READ_PAGE_MAX < TOOL_OUT_READFILE，整段不被砍），
 * 页脚写明下一个 offset。 */
const mReadPage = /const READ_PAGE_MAX\s*=\s*(\d+);/.exec(toolsCode);
const mReadCap = /const TOOL_OUT_READFILE\s*=\s*(\d+);/.exec(toolsCode);
t.ok('read_file 有独立页长 READ_PAGE_MAX 且小于 TOOL_OUT_READFILE（不被 clipToolResult 再砍）',
  !!mReadPage && !!mReadCap && Number(mReadPage[1]) + 500 <= Number(mReadCap[1]),
  'READ_PAGE_MAX=' + (mReadPage && mReadPage[1]) + ' TOOL_OUT_READFILE=' + (mReadCap && mReadCap[1]));
const atRead = toolsCode.indexOf("name: 'read_file'");
const readBody = atRead >= 0 ? toolsCode.slice(atRead, toolsCode.indexOf("name: 'write_file'", atRead)) : '';
t.ok('read_file 调 readTextPage 前把 limit 夹到 READ_PAGE_MAX',
  /Math\.min\(limRaw,\s*READ_PAGE_MAX\)/.test(readBody), '没夹 limit，仍会被截断');
/* 【2026-12-27 放宽】页脚除了 offset=end 还同时给出 start_line=下一行（治行号当字符 offset）。
 * 正则只认「后面还有 N 字，用 offset=end」这半截，括号注释不受影响。 */
t.ok('read_file 页脚给出「后面还有 N 字，用 offset=end 继续读」',
  /后面还有 \$\{page\.total - end\} 字，用 offset=\$\{end\}/.test(readBody),
  '没给续读 offset，模型只能重读或瞎猜');
t.ok('中小结果不进预算闸（TURN_SQUEEZE_MIN 保底）',
  /TURN_SQUEEZE_MIN\s*=\s*\d+/.test(agentCode)
  && /text\.length <= Math\.max\(TURN_HEAD \+ TURN_TAIL, TURN_SQUEEZE_MIN\)\)\s*return content;/.test(agentCode));

/* ── ③ 三个「整轮」计数器必须每轮归零 ── */
/**
 * 同样不锁名字：守的是「每轮开头把这三样清回去」这件事。
 * 现在清的是会话桶上的三个字段，所以判据放宽成「三样都在某处被赋回零值」。
 */
t.ok('本轮工具字数每轮归零', /(turnChars|_turnToolChars)\s*=\s*0\b/.test(agentCode));
t.ok('本轮工具计数每轮归零', /(toolCallCount|_toolCallCount)\s*=\s*0\b/.test(agentCode));
t.ok('敷衍重问标记每轮归零', /(fillerRetried|_fillerRetried)\s*=\s*false\b/.test(agentCode));

/* ── ④ 真跑一遍：五种形态 ── */
{
  /**
   * 【2026-11-18 修·截取源码不能假设 LF 换行】
   *
   * 原来写的是 `tools.indexOf('\n}\n', at2)` —— 要求 `}` 前后都是**纯 \n**。
   * 可 git 在 Windows 上会把工作区写成 CRLF，这时文件里是 `\r\n}\r\n`，
   * `'\n}\n'` 一个都匹配不着 → indexOf 返回 -1 → end2 = 1
   * → `slice(130149, 1)` 得到空串 → 跑起来报 `clipToolResult is not defined`。
   *
   * 这个失败**跟被测代码没关系**，纯粹是检查脚本自己的换行假设错了。
   * 现在改成「先归一化成 LF 再截」，谁也不用管工作区是哪种换行。
   */
  const toolsLF = tools.replace(/\r\n/g, '\n');
  const at2 = toolsLF.indexOf('async function clipToolResult');
  const end2 = toolsLF.indexOf('\n}\n', at2) + 2;
  const body2 = toolsLF.slice(at2, end2);
  const harness = `
    const TOOL_OUT_MAX = 8000;
    const TOOL_OUT_READFILE = 20000;
    const TOOL_OUT_HEAD = 1200;
    const TOOL_OUT_TAIL = 900;
    const saved = [];
    async function saveToolOut(sessionId, name, text) { saved.push(text.length); return 'TMP/' + name + '.txt'; }
    ${body2}
    return { clipToolResult, saved };
  `;
  const { clipToolResult, saved } = new Function(harness)();
  const big = 'A'.repeat(30000);
  const inRange = (n) => n > 1500 && n <= 4000;

  const a = await clipToolResult('run_command', { ok: true, output: big }, 's');
  t.ok('字符串超长被截', typeof a.output === 'string' && inRange(a.output.length));

  const b = await clipToolResult('video_read', { ok: true, output: { text: big, images: ['/a.png'] } }, 's');
  t.ok('对象带 text：text 被截', typeof b.output.text === 'string' && inRange(b.output.text.length));
  t.ok('对象带 text：images 原样保住', Array.isArray(b.output.images) && b.output.images.length === 1);
  t.ok('对象带 text：形状没被压成字符串', typeof b.output === 'object' && b.output !== null);

  const c = await clipToolResult('ui_observe', { ok: true, output: { foo: big } }, 's');
  t.ok('纯对象序列化后被截', typeof c.output === 'string' && inRange(c.output.length));

  const d = await clipToolResult('say', { ok: true, output: '好的' }, 's');
  t.ok('短结果原样放行', d.output === '好的');

  const e = await clipToolResult('x', { ok: true, output: null }, 's');
  t.ok('null 不报错', e.output === null);

  t.ok('超长的三份都落了盘', saved.length === 3);
}

t.done();
