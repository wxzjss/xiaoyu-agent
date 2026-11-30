import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * check-session-forget.mjs —— 【会话删了要清什么：清单只许有一份】
 *
 * 2026-11-30 抓到的真缺陷：
 *   「删会话」有三个入口（自动丢弃空壳 / 单个删除 / 批量删除），
 *   **每一处都手写了一串 `try { xxx(id) } catch {}`**，三份清单肉眼可见地不一致：
 *
 *     · `folded.mjs` 的 `clearSession`      —— 注释写「删会话时一起删」，**全库没调用方**
 *     · `tool-expand-book.mjs` 的 `forgetSession` —— 注释写「会话关掉时清账」，**全库没调用方**
 *     · 批量删除那处**漏了 `clearSessionPersona`**（单个删除有）
 *
 *   危害不止「多占几百字节」：这些表都以 sessionId 为键，一旦 id 被复用
 *   （恢复会话、导入导出、主人手工改 json），残留状态就**串到另一个会话身上**
 *   —— 展开表串了只是白背几个 schema，人设串了是新会话顶着别人的设定开口。
 *
 * 四类断言：
 *   ① 统一入口存在，且清单里六件事都在
 *   ② 三个删会话入口都只调它，不许再散写
 *   ③ 每件被清的接口都真的存在、真的被 import（防「写了名字但模块根本没导」）
 *   ④ 反向自证：把某一处散写塞回去，②必须抓得住
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
const note = (s) => console.log('    · ' + s);

const SERVER = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');

/** 剥注释：不剥的话「注释里解释这个缺陷」会被误判成缺陷（MEMORY 第 17/25 条） */
function strip(code) {
  return String(code)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//')) return '';
      const i = line.indexOf('//');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');
}
const CODE = strip(SERVER);

/* ── ① 统一入口存在，六件事都在 ── */
console.log('\n── ① 统一入口 forgetEverythingAboutSession ──');
const FN_RE = /function\s+forgetEverythingAboutSession\s*\([^)]*\)\s*\{/;
const hasFn = FN_RE.test(CODE);
ok('①统一入口函数存在', hasFn);

/** 抠函数体 */
function bodyOf(src, name) {
  const at = src.search(new RegExp('function\\s+' + name + '\\s*\\('));
  if (at < 0) return '';
  const start = src.indexOf('{', at);
  if (start < 0) return '';
  let depth = 0;
  for (let i = start; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(at, i + 1); }
  }
  return '';
}
const FN = bodyOf(CODE, 'forgetEverythingAboutSession');

const MUST_CLEAR = [
  { key: 'trashMemory', why: '会话记忆本' },
  { key: 'forgetTaskSession', why: '办事模式 worker' },
  { key: 'forgetReadTrack', why: '读文件记账本' },
  { key: 'clearSessionPersona', why: '按会话的人设' },
  { key: 'forgetExpandBook', why: '工具展开表（原来从没清过）' },
  { key: 'clearFoldedSession', why: '折叠存档（原来从没清过）' },
  { key: 'clearOverride', why: '模型/思考强度覆盖（原来从没清过）' },
  { key: 'forgetFishSession', why: '小鱼在不在（原来从没清过）' },
  { key: 'forgetWhaleSession', why: '叫不叫小鲸（原来从没清过）' },
];
if (hasFn) {
  for (const m of MUST_CLEAR) {
    const has = new RegExp(m.key + '\\s*\\(').test(FN);
    ok('①清单里有 ' + m.key + '（' + m.why + '）', has, has ? '' : '漏了 —— 这条状态会跨会话残留');
  }
}

/* ── ② 三个入口都只调它，不许再散写 ── */
console.log('\n── ② 三个删会话入口都走统一入口 ──');
const callCount = (CODE.match(/forgetEverythingAboutSession\s*\(/g) || []).length;
/* 1 处定义 + 3 处调用 = 4 */
ok('②三处调用 + 一处定义', callCount === 4, '实际 ' + callCount + ' 处');

/**
 * 散写判据：这三件事的调用若出现在**统一入口之外**，就是又写了一份清单。
 * 注意 `trashMemory` 的定义在 session-memory.mjs 里，server.mjs 只该在统一入口里调它。
 */
let stray = 0;
const strayLines = [];
{
  /* 把统一入口函数体挖掉，剩下的是「别处」 */
  const outside = FN ? CODE.replace(FN, ' ') : CODE;
  for (const m of MUST_CLEAR) {
    /* 只认「被当成语句调用」：`xxx(id)` 或 `xxx(sid)`，不是 import 也不是定义 */
    const re = new RegExp('(^|[^.\\w])' + m.key + '\\s*\\(', 'g');
    let hit;
    while ((hit = re.exec(outside))) {
      stray += 1;
      const line = outside.slice(0, hit.index).split('\n').length;
      strayLines.push(m.key + ' @ 第 ' + line + ' 行左右');
    }
  }
}
ok('②统一入口之外没有任何一处散写清理', stray === 0,
  stray ? strayLines.slice(0, 6).join('；') : '全部收在一处 ✓');
if (stray) note('散写会跟统一入口的清单漂移 —— 三处各写一遍必然漏，这就是这次抓到的形状');

/* ── ③ 六件事的接口都真的被 import 进来了 ── */
console.log('\n── ③ 六件事的接口真的导进来了吗 ──');
for (const m of MUST_CLEAR) {
  /* server.mjs 里要么直接 import 这个名字，要么 import 时 as 成这个名字 */
  const imported = new RegExp('import\\s*\\{[^}]*\\b' + m.key + '\\b[^}]*\\}').test(CODE);
  ok('③' + m.key + ' 在 server.mjs 的 import 里', imported,
    imported ? '' : '清单里写了它、模块却没导进来 —— 真跑起来就是 ReferenceError');
}

/* ── ④ 每个被清的接口在自己模块里确实 export 了 ── */
console.log('\n── ④ 那些接口在自己模块里确实存在 ──');
const WHERE = [
  { key: 'trashMemory', file: 'src/session-memory.mjs' },
  { key: 'forgetTaskSession', file: 'src/task-mode.mjs' },
  { key: 'forgetReadTrack', file: 'src/read-track.mjs' },
  { key: 'clearSessionPersona', file: 'src/persona-session.mjs' },
  { key: 'forgetExpandBook', file: 'src/tool-expand-book.mjs' },
  { key: 'clearFoldedSession', file: 'src/folded.mjs' },
  { key: 'clearOverride', file: 'src/session-overrides.mjs' },
  { key: 'forgetFishSession', file: 'src/fish-presence.mjs' },
  { key: 'forgetWhaleSession', file: 'src/whale-presence.mjs' },
];
for (const w of WHERE) {
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, w.file), 'utf8'); } catch { src = ''; }
  /* 别名导入时原函数名可能不同，两种都认 */
  const aliased = new RegExp('\\b([A-Za-z_$][\\w$]*)\\s+as\\s+' + w.key + '\\b').exec(CODE);
  const realName = aliased ? aliased[1] : w.key;
  const exported = new RegExp('export\\s+(?:async\\s+)?function\\s+' + realName + '\\b').test(src);
  ok('④' + w.file + ' 里 export 了 ' + realName, exported,
    exported ? (realName !== w.key ? '（以 ' + w.key + ' 导入）' : '') : '找不到 —— 清单指向空气');
}

/* ── ⑤ 反向自证：散写判据抓得住 ── */
console.log('\n── ⑤ 判据自证 ──');
{
  const badSample = strip(`
    function somewhereElse(id) {
      try { trashMemory(id); } catch {}
      try { clearSessionPersona(id); } catch {}
    }
  `);
  let hits = 0;
  for (const m of MUST_CLEAR) {
    const re = new RegExp('(^|[^.\\w])' + m.key + '\\s*\\(', 'g');
    if (re.test(badSample)) hits += 1;
  }
  ok('⑤散写判据抓得住「又在别处写了一份」', hits >= 2, '抓到 ' + hits + ' 处');
}

console.log('');
if (fail === 0) {
  console.log('会话清理清单：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('会话清理清单：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exitCode = 1;
}