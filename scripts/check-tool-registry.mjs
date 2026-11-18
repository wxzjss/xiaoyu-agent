/**
 * 【2026-11-18 加·工具登记自检】
 *
 * 为什么要有这个：
 *   这个项目的工具散在 10 个文件里（tools.mjs 44 个，还有 ui/browser/screen/video/office/
 *   borrowed 各自的），而「这个工具属于哪个功能开关」是**另一处**手工登记
 *   （features.mjs 的 `tools: [...]` 数组，共 41 组）。
 *   两边靠人眼对齐 —— 加了工具忘了登记，症状是：
 *     · 工具在 enabledToolSchemas 里根本没出现（因为功能开关算它没开）；
 *     · 模型看不见它，但代码里明明写了实现；
 *     · 没有任何报错，就是"用不了"。
 *   这类失效最坑：`memory_search` 就漏登记过一次，查了半天。
 *
 * 这个脚本干三件事：
 *   ① 扫出所有工具名（按定义文件）
 *   ② 扫出 features.mjs 里登记的名字
 *   ③ 对账，报「定义了但没登记」和「登记了但没定义」
 *
 * 顺带验：每个工具都得有个**人话名字**（界面上显示「跑命令」而不是 run_command）——
 * 这条来自主人 2026-11-09 的要求（`tools.mjs` 里叫 `label`）。
 *
 * 跑法：node scripts/check-tool-registry.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const bad = [];
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  [ok] ' + name); }
  else { fail++; bad.push(name); console.log('  [!!] ' + name + (detail ? '  ← ' + detail : '')); }
}
function note(t) { console.log('  ·  ' + t); }

/* ── ① 扫工具定义 ───────────────────────────────────────────────
 * 只认「看起来像工具定义」的写法，避免把别的 name: 'xxx' 算进来。
 * 目前两种形态：{ name: 'x', description: ..., params: ... } 和
 * makeXxxTool({ name: 'x', ... }) —— 都用 `name: '字面量'`。
 */
const TOOL_FILES = [
  'tools.mjs', 'tools-ui.mjs', 'tools-screen.mjs', 'tools-browser.mjs',
  'tools-video.mjs', 'tools-office.mjs', 'tools-say.mjs', 'tools-qq-send.mjs',
  'borrowed-tools-defs.mjs', 'tools-sendfile.mjs',
];

const defined = new Map();   // name -> 文件
for (const f of TOOL_FILES) {
  const p = join(ROOT, 'src', f);
  let src;
  try { src = readFileSync(p, 'utf8'); } catch { continue; }
  /* 【单双引号都得认】tools-sendfile.mjs 的 send_file 用的是双引号
   * （`name: "send_file"`），第一版只匹单引号，把它漏成了「幽灵工具」。 */
  for (const m of src.matchAll(/\bname:\s*['"]([a-z][a-z0-9_]{1,40})['"]/g)) {
    const n = m[1];
    if (!defined.has(n)) defined.set(n, f);
  }
}

/* ── ② 扫 features.mjs 的登记 ── */
const featSrc = readFileSync(join(ROOT, 'src', 'features.mjs'), 'utf8');
const registered = new Set();
/* 只认 `tools: [ ... ]` 数组里的字符串字面量，别把 feature 自己的 name 也算进来。
 * 单双引号都认 —— 同一份文件里两种写法混着用。 */
for (const m of featSrc.matchAll(/tools:\s*\[([\s\S]*?)\]/g)) {
  for (const s of m[1].matchAll(/['"]([a-z][a-z0-9_]{1,40})['"]/g)) registered.add(s[1]);
}

/* ── ③ 对账 ── */
console.log('\n一、工具定义 vs 功能开关登记');
note('定义了 ' + defined.size + ' 个工具（分布在 ' + new Set(defined.values()).size + ' 个文件）');
note('features.mjs 里登记了 ' + registered.size + ' 个名字');

const notRegistered = [...defined.keys()].filter((n) => !registered.has(n)).sort();
const ghost = [...registered].filter((n) => !defined.has(n)).sort();

ok(notRegistered.length === 0,
  '每个工具都在 features.mjs 里登记过（漏登记 = 模型根本看不见它）',
  notRegistered.length ? notRegistered.slice(0, 12).join(', ') + (notRegistered.length > 12 ? ' …' : '') : '');

/* 「登记了但没定义」单独说明：不是硬错（可能是别的工具子集、或者名字改了），
 * 但值得看一眼 —— 因为 features 里挂一个不存在的工具，说明那段登记过时了。 */
if (ghost.length) {
  note('登记了但找不到定义（' + ghost.length + ' 个，不判红但要留意）：' + ghost.slice(0, 10).join(', '));
} else {
  ok(true, '没有「登记了但没定义」的幽灵工具');
}

/* ── ④ 每个工具都得有人在 enabledToolSchemas 里导出 ── */
console.log('\n二、工具真的会被交给模型吗');
{
  const tSrc = readFileSync(join(ROOT, 'src', 'tools.mjs'), 'utf8');
  /* 找 enabledToolSchemas / allToolDefs 之类的汇总出口，确认它把各文件都收进去了 */
  const hasUi = /uiToolDefs/.test(tSrc);
  const hasBrowser = /browserTools/.test(tSrc);
  const hasVideo = /videoTools/.test(tSrc);
  const hasScreen = /screenTools/.test(tSrc);
  const hasBorrowed = /borrowedToolDefs/.test(tSrc);
  ok(hasUi, 'tools.mjs 汇总了 uiToolDefs');
  ok(hasBrowser, 'tools.mjs 汇总了 browserTools');
  ok(hasVideo, 'tools.mjs 汇总了 videoTools');
  ok(hasScreen, 'tools.mjs 汇总了 screenTools');
  ok(hasBorrowed, 'tools.mjs 汇总了 borrowedToolDefs');
}

/* ── ⑤ 人话名字 ──────────────────────────────────────────────
 * 主人 2026-11-09 原话：界面要写「跑命令」不是 run_command。
 *
 * 【关键：这个项目**不用 label 字段**，人话名字来自功能开关反查】
 * `agent.mjs` 的 toolCn(name) 是这么写的：
 *     featureNameOfTool(name) || name
 * 也就是说：工具归到哪个 feature，界面上就显示那个 feature 的名字
 * （run_command 在「跑命令」那个 feature 下）。反查不到就露英文原名。
 *
 * 所以「有没人话名字」= 「这个工具归到某个 feature 了吗」——
 * 跟第一节的「登记」是**同一件事**。这里复用那份数据，不再重复判。
 */
console.log('\n三、界面人话名字（来自 featureNameOfTool 反查，不靠 label 字段）');
{
  /* 兜底：真有两个工具都没归到 feature，第一节已经判红了。这里只做个交叉说明。 */
  ok(notRegistered.length === 0,
    '每个工具都能反查到中文名（归了 feature 才有名字，否则界面露英文原名）',
    notRegistered.length ? notRegistered.slice(0, 8).join(', ') : '');
  /* 确认反查的实现确实走 featureNameOfTool，而不是某个不存在的 label */
  const agentSrc = readFileSync(join(ROOT, 'src', 'agent.mjs'), 'utf8');
  const usesFeatureName = /function toolCn\(name\)[\s\S]{0,300}featureNameOfTool/.test(agentSrc);
  ok(usesFeatureName, 'toolCn 确实用 featureNameOfTool 反查（不依赖 label 字段）');
}

/* ── ⑥ 提示词里提到的工具名得真实存在 ──
 * 这条防的是「提示词让她用某个工具，但那个工具早改名/删了」。
 */
console.log('\n四、提示词里点名的工具都得真实存在');
{
  let promptTxt = '';
  for (const f of ['persona/FACTORY-PROMPT.md']) {
    try { promptTxt += readFileSync(join(ROOT, f), 'utf8'); } catch {}
  }
  try { promptTxt += readFileSync(join(ROOT, 'src', 'persona.mjs'), 'utf8'); } catch {}

  /* 从提示词里捞「看起来像工具名」的词（小写+下划线，2 段以上） */
  const mentioned = new Set();
  for (const m of promptTxt.matchAll(/\b([a-z][a-z0-9]*_[a-z0-9_]{2,})\b/g)) {
    mentioned.add(m[1]);
  }
  const knownNonTools = new Set([
    'ui_guard', 'ui_tree', 'cmd_guard', 'tool_out', 'harness_metrics', 'openai_compat',
    'node_check', 'utf_8', 'text_plain', 'application_json', 'no_cache', 'max_rounds',
    'tool_call', 'tool_calls', 'sub_agent', 'chunk_size', 'accept_encoding',
  ]);
  const missing = [...mentioned].filter((n) => !defined.has(n) && !knownNonTools.has(n)).sort();
  /* 提示词里出现非工具词很正常（配置键、路径、函数名），所以这条只报告不判红 */
  if (missing.length) {
    note('提示词里出现但工具表里没有的（' + missing.length + ' 个，多半是配置键/函数名，扫一眼就行）：');
    note('  ' + missing.slice(0, 15).join(', ') + (missing.length > 15 ? ' …' : ''));
  } else {
    ok(true, '提示词里没有指向不存在工具的引用');
  }
}

/* ── 汇总 ── */
console.log('\n' + '─'.repeat(50));
if (fail) {
  console.log('不通过 ' + fail + ' 项：');
  for (const b of bad) console.log('  - ' + b);
}
console.log('工具登记自检：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
