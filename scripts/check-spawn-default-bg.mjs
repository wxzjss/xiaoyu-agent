/**
 * check-spawn-default-bg.mjs — 守「派活默认后台」这件事，描述绝不许再跟实现说反。
 *
 * 【为什么要有这个门禁 · 2026-11-23 主人报的现场】
 *
 * 主人原话大意：派子Agent 跑回归时，柜子里那张【派活】一直金色转圈、秒数跟子Agent
 * 同步涨；这期间他插话发出去，**一直等到子Agent 跑完回归**才收到；
 * 子Agent 一跑完，那张卡的金色就没了。
 *
 * 一查：实现（src/tools.mjs）2026-11-15 就改成「不填 background = 后台」了，
 * 可 `spawn_worker` 的 description 第一句当时写的还是
 *     「默认你在这等它干完、拿到汇报再继续」
 * ——**正好说反**。模型照着描述理解，就会以为不填是同步、
 * 或者显式写 background:false 去「等结果」，一等等好几分钟，
 * 主轮整个冻住、主人的插话只能躺在信箱里。
 *
 * 这类「描述跟实现反着写」的病最阴：代码没错、门禁全绿、跑起来才知道不对，
 * 而且它只在「模型决定怎么传参」这一层显形，谁也搜不到。
 * 所以这里把它钉死：**描述里必须出现「不填 = 后台」这层意思，
 * 且不许出现「默认等它干完」这种反话**。
 *
 * 这个脚本只读源码、不跑真机，秒级完成。
 */
import { readFileSync } from 'node:fs';

const tools = readFileSync(new URL('../src/tools.mjs', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  [!!] ' + n + (x ? '  → ' + x : '')); }
};

/**
 * 把某个工具定义整段切出来。
 * 做法：从 `name: 'xxx',` 往后找到下一个顶层 `name: '` 或者文件结尾。
 * 不引 AST —— 这个文件里工具定义都是同一个形状，字符串切足够稳，
 * 而且坏了会立刻报「切不到」而不是静默放过。
 */
function toolBlock(src, toolName) {
  const key = "name: '" + toolName + "'";
  const at = src.indexOf(key);
  if (at < 0) return null;
  const next = src.indexOf("name: '", at + key.length);
  return src.slice(at, next < 0 ? src.length : next);
}

/**
 * 【必须剥注释再看 · 2026-11-23 这个门禁自己踩到的】
 *
 * 第一版没剥注释，结果报「描述里写着默认等它干完」——
 * 可那句话其实在**解释历史 bug 的注释里**（"原来描述第一句写的是…"），
 * 描述正文早就改对了。不剥注释就会把「说明文字」当成「代码事实」，
 * 这正是这类静态检查最容易犯的错：**检查器自己变成假阳性来源**。
 *
 * 只剥块注释和整行 `//`：描述是单引号字符串，里面不会出现 `/*`，
 * 所以剥起来不会伤到正文。
 */
const stripComments = (s) => s
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/^\s*\/\/.*$/gm, ' ');

/** 只看 description 那一段（描述 = 从 description: 到 parameters: 之前） */
function descOf(blk) {
  const clean = stripComments(blk);
  const at = clean.indexOf('description:');
  if (at < 0) return '';
  const end = clean.indexOf('parameters:', at);
  return clean.slice(at, end < 0 ? clean.length : end);
}

for (const tool of ['spawn_worker', 'spawn_workers']) {
  const blk = toolBlock(tools, tool);
  if (!blk) { ok('能切出 ' + tool + ' 的定义', false, '找不到 name: \'' + tool + '\''); continue; }
  const desc = descOf(blk);

  /* ① 描述里必须写明「不填 = 后台」（这是实现的口径，不许含糊） */
  const saysDefaultBg = /不填[^。]{0,24}就是后台/.test(desc)
    || /不填\s*=\s*全部?后台/.test(desc);
  ok(tool + ' 描述写明「不填就是后台」', saysDefaultBg,
    '描述里没有「不填 = 后台」这层意思 —— 模型会以为不填是同步');

  /* ② 描述里不许出现「默认等它干完」这类反话（只看描述，不看注释） */
  const saysDefaultWait = /默认[^。]{0,24}等它干完/.test(desc);
  ok(tool + ' 描述没有「默认等它干完」这类反话', !saysDefaultWait,
    '描述里写着「默认等它干完」，跟实现（不填 = 后台）正好相反');
}

/* ③ 实现侧的口径也要钉住：不填必须走后台分支 */
ok('实现里 background !== false 就走后台（不填 = 后台）',
  /if\s*\(\s*background\s*!==\s*false\s*\)/.test(tools),
  'src/tools.mjs 里找不到 `if (background !== false)` —— 后台分支的判据被改过了');

/* ④ 后台分支的返回文案必须是「派出去了，正在后台干」（历史数据靠它区分两条分支） */
const bgMark = tools.includes('派出去了，正在后台干');
ok('后台分支返回文案含「派出去了，正在后台干」', bgMark,
  '返回文案变了 —— 排查历史时靠这句话区分同步/后台，改文案要同步改排查脚本');

/* ⑤ 同步分支必须能看出来（返回文案含「回来了」），别把两条分支写成一样的 */
ok('同步分支返回文案含「回来了」（两条分支可区分）',
  tools.includes('回来了'),
  '同步分支的返回文案变了');

console.log('\n── 派活默认后台：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
