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
  /* 【2026-12-03 加·第二批漏网】这三条是实测出来的死键率：
   * openings 2924/2974、admin-mode 9/18、feature-by-session 2/3。
   * 都是「以 sessionId 为键、只增不减」，删会话时从没清过。
   *
   * 注意 drafts（`dropDraft`）**故意不放进这张表**：
   * 它在「每轮收尾」也会合法调用（正常删自己的草稿），放进 ②「不许散写」
   * 那条判据会直接误报六处。它由下面的 ⑥ 动态哨兵单独守 ——
   * 判据要守「删会话时清没清」，不是守「这个名字有没有出现在别处」。 */
  { key: 'forgetOpening', why: '开过场的记号' },
  { key: 'forgetAdminSession', why: '管理员开关' },
  { key: 'forgetFeatureSession', why: '按会话的功能开关' },
  /* 【2026-12-03 加·第五种形状：「有函数，但没有干这件事的调用点」】
   * inbox 不是 peers 那种「连清理函数都没有」，而是**有一个 `clearInbox`，
   * 但它干的是另一件事**（/api/stop = 这一轮停手）。
   * 全库 grep `clearInbox(` 只有 1 个调用点，生产上没有任何人把它当
   * 「删会话」用；`purgeStale` 只管 30 分钟过期。实测当天 0 个文件，
   * 所以光看数据看不出来 —— 这正是 MEMORY 第 26 条：
   * 判据不是「有没有函数」，是「有没有调用点」。 */
  { key: 'forgetInbox', why: '压着还没送进去的插话' },
  /* 【2026-12-04 加·第七种形态】`.state/oversize/` 放的是「超窗被截断的原文」，
   * 文件名 `<id>-<序号>-<时间戳>.txt` —— **id 当前缀、后面两段可变后缀**。
   * 全库 grep `oversize` 只有写入（saveOversize）和一句 warn，**没有任何清理代码**，
   * 这个目录也没有任何上限。实测 4 个文件 / 10.5MB。
   * 又一次「有写入、没清理」—— 跟 peers 同形，但比 peers 重（那 10.5MB 是主人亲口打的字）。 */
  { key: 'forgetOversize', why: '超窗截断前的原文' },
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
  { key: 'forgetFishSession', file: 'src/fish-presence.mjs' },
  { key: 'forgetWhaleSession', file: 'src/whale-presence.mjs' },
  { key: 'dropDraft', file: 'src/turn-draft.mjs' },
  { key: 'forgetOpening', file: 'src/opening.mjs' },
  { key: 'forgetAdminSession', file: 'src/admin-mode.mjs' },
  { key: 'forgetFeatureSession', file: 'src/features.mjs' },
  { key: 'forgetInbox', file: 'src/inbox.mjs' },
  { key: 'forgetOversize', file: 'src/compress.mjs' },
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

/* ── ⑥ 动态哨兵：扫源码结构，找出「以会话 id 为键」的表，核对清理入口 ──
 *
 * 【2026-12-03 加·为什么光有上面那张静态清单不够】
 *
 * 上面 ①④ 都是**硬编码名单**。这个病已经复发过三批（11-30 一批 5 张、
 * 12-03 两批共 4+4 张），每次都是「有人加了张新表，没人记得往清单里补一行」。
 * 硬编码清单守不住「将来加的第 N 种状态」。这正是 MEMORY 27c 那条：
 * **补法不是再加几行，而是加一条不读名单、去读结构的哨兵。**
 *
 * ═══ 【2026-12-03 修·这条哨兵的第一版是假的】══
 *
 * 第一版的注释写着「不读名单，去读文件」，函数体却是：
 *     const KNOWN_SESSION_TABLES = { 'openings.json': 'forgetOpening', ... };
 *     for (const [file, fn] of Object.entries(KNOWN_SESSION_TABLES)) { ... }
 * —— **它是硬编码名单换了个名字。** 它测的仍然是「我记得的那几张表」，
 * 所以它对着 7 张全绿，而同时期真实存在的 4 张表（agents.bySession 2056 死键、
 * agents.groupBySession 7173 死键、identity 29、spectator、goals）一张都没被看见。
 *
 * 这一版改成真的扫结构：遍历 src 下所有 .mjs，剥注释后找两种旁证
 *   ① 模块里出现 `[sessionId] =` / `[sid] =` 这类**按会话为键的写**
 *   ② 模块里出现 `'xxx.json'` 这样的状态文件名
 * 两个同时成立 → 这个模块里有一张「以会话为键的表」，必须能在统一入口找到
 * 一个 `forget*Session` / `clear*Session` 之类的清理函数。
 *
 * 判据是「模块级」而不是「文件名级」：文件里同时有多张表（features.mjs 就有
 * 四张），只要该模块有清理入口就算过 —— 宁可粗一点也绝不误报，误报会逼着
 * 以后的人往这加白名单，白名单一多这条哨兵就废了。
 */
console.log('\n── ⑥ 动态哨兵：扫结构找出「以会话为键」的表 ──');
{
  /** 已知「按会话为键」的表 → 清理它的函数名（这一份只做参考输出，判据不依赖它） */
  const KNOWN_SESSION_TABLES = {
    'openings.json': 'forgetOpening',
    'admin-mode.json': 'forgetAdminSession',
    'feature-by-session.json': 'forgetFeatureSession',
    'fish-on.json': 'forgetFishSession',
    'whale-on.json': 'forgetWhaleSession',
    'session-overrides.json': 'clearOverride',
    'persona-sessions.json': 'clearSessionPersona',
    'drafts': 'dropDraft',
    'identity.json': 'forgetIdentitySession',
    'agents.json': 'forgetAgentSession',
    'spectator.json': 'forgetSpectatorSession',
    'goals.json': 'forgetGoalSession',
    'task-mode.json': 'forgetTaskSession',
  };

  /* ── 真扫描：src/**\/*.mjs，剥注释后找「按会话键写」+「状态文件名」 ── */
  const SRCDIR = path.join(ROOT, 'src');
  function walkMjs(d, out = []) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return out; }
    for (const e of list) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walkMjs(p, out);
      else if (e.name.endsWith('.mjs')) out.push(p);
    }
    return out;
  }
  /* 这个「剥注释」是判据的一部分，必须够狠：MEMORY 16 条说得很清楚，
   * 不剥干净的话「解释这个缺陷的注释」会把它自己判成缺陷。 */
  function stripCode(code) {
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

  const keyedModules = [];
  for (const f of walkMjs(SRCDIR)) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    /* 统一入口自己就在 server.mjs 里。把它算进来，它会因为「自己没调自己」
     * 被判成「一张表都没清」—— 这是纯误报（第一版就撞上了）。 */
    if (rel === 'src/server.mjs') continue;
    const code = stripCode(fs.readFileSync(f, 'utf8'));
    /* ① 抠出**每一张**「按会话为键写」的表名（组 1 是表名，可能带 a.b 前缀） */
    const tables = new Set();
    {
      /* 【2026-12-03 四改·别把被赋值的局部变量当成表名】
       * 第一版写成 `data.groupBySession[sid] = out` 时，正则抓到的是 `out`
       * ——`out` 是右边那个值，不是左边那张表。后来改成要求左边必须是
       * **带 `.` 的成员访问**（`data.xxx[sid] =`），或者左边就是裸名字但在
       * 该文件里被 `const/let x = {` 声明过（`map[sid] = next` 那种）。
       *
       * 更稳的做法：只取「右边不是同一个标识符」的情况，并且排除
       * `const out = ...` 这类明显是局部变量名的常见词。宁可用白名单排除，
       * 因为漏一张表（几千个死键）比多报一个假名贵得多 —— 但假名会让人
       * 以后往这加白名单，白名单一多这条哨兵就废了，所以还是要排干净。 */
      const LOCAL_NAMES = new Set(['out', 'cur', 'next', 'kept', 'ids', 'list', 'v', 'val', 'obj', 'map2', 'tmp', 'clean', 'arr', 'row']);
      const re = /([A-Za-z0-9_$.]+)\s*\[\s*(?:String\(\s*)?(?:sessionId|sid)(?:\s*\))?\s*\]\s*=(?!=)\s*([A-Za-z0-9_$]+)?/g;
      let m;
      while ((m = re.exec(code))) {
        const lhs = m[1];
        const rhs = m[2] || '';
        const last = lhs.split('.').pop();
        if (!last || last === 'String') continue;
        /* 左边是带点的成员访问（`data.bySession`）→ 一定是表 */
        const isMember = lhs.includes('.');
        if (!isMember) {
          /* 裸名字：如果右边就是同一个词、或者它是常见局部变量名，跳过 */
          if (rhs && rhs === last) continue;
          if (LOCAL_NAMES.has(last)) continue;
        }
        tables.add(last);
      }
    }
    if (!tables.size) continue;
    /* ② 状态文件名（.json 字面量）。只认 `xxx.json` 这种，不认 `x.js`。
     * 第一版自证样本写成 after-restart.js，正则 `[A-Za-z0-9_.\-]+\.json` 里的
     * `\-` 让 `\.json` 变成了「. 或 j 或 s 或 o 或 n」→ 把 .js 也吃掉了。 */
    const files = [...new Set([...code.matchAll(/['"]([A-Za-z0-9_.-]+\.json)['"]/g)].map((m) => m[1]))];
    if (!files.length) continue;
    /* ③ 该模块有没有一个「明显是清理」的导出 */
    const cleanupFns = [...code.matchAll(/export\s+function\s+((?:forget|clear|drop)[A-Za-z0-9_]*)/g)]
      .map((m) => m[1]);
    keyedModules.push({ file: rel, tables: [...tables], files, cleanupFns, code });
  }

  ok('⑥哨兵真的扫到了源码（不是空转）', keyedModules.length >= 8,
    '扫到 ' + keyedModules.length + ' 个模块 —— 少于 8 说明扫描本身写坏了');

  /* ── 真判据：每个被扫到的模块，都得有一个清理函数出现在统一入口里 ──
   *
   * 注意「别名」：模块里导出的是 `forgetSession`，统一入口里用的是
   * `forgetSession as forgetTaskSession` 之后的 `forgetTaskSession`。
   * 只按导出名查会漏，必须把 server.mjs 的 import 别名表也算进来
   * （第一版就因此把 task-mode 误判成「没进统一入口」）。 */
  const ALIAS = new Map();     // 本地名 → 原导出名
  {
    /* `import { a, b as c } from './x.mjs'` 这种一行或多行 */
    const importRe = /import\s*\{([\s\S]*?)\}\s*from\s*'\.\/[^']+'/g;
    let m;
    while ((m = importRe.exec(CODE))) {
      for (const part of m[1].split(',')) {
        const t = part.trim().replace(/\/\*[\s\S]*?\*\//g, '').trim();
        if (!t) continue;
        const am = /^([A-Za-z0-9_$]+)\s+as\s+([A-Za-z0-9_$]+)$/.exec(t);
        if (am) ALIAS.set(am[2], am[1]);
        else if (/^[A-Za-z0-9_$]+$/.test(t)) ALIAS.set(t, t);
      }
    }
  }
  /** 这个导出名有没有以任何名字出现在统一入口里 */
  function inUnifiedEntry(exportName) {
    if (new RegExp('\\b' + exportName + '\\s*\\(').test(FN)) return true;
    for (const [local, orig] of ALIAS) {
      if (orig === exportName && new RegExp('\\b' + local + '\\s*\\(').test(FN)) return true;
    }
    return false;
  }

  const missing = [];
  for (const m of keyedModules) {
    const usable = m.cleanupFns.filter(inUnifiedEntry);
    if (!usable.length) {
      missing.push(m.file + '（' + m.files.join(',') + '）'
        + (m.cleanupFns.length ? ' —— 有 ' + m.cleanupFns.join('/') + ' 但没进统一入口' : ' —— 一个清理函数都没有'));
    }
  }
  ok('⑥凡是以会话为键的表，都有清理函数且进了统一入口', missing.length === 0,
    missing.length ? missing.slice(0, 6).join(' ｜ ') : '共 ' + keyedModules.length + ' 个模块全部覆盖 ✓');
  if (missing.length) {
    note('漏一张表的后果：id 一旦被复用，新会话顶着别人的状态开口，而且一声不响');
  }

  /* ══════════════════════════════════════════════════════════════
   * ★ 关键升级：从「模块级」提到「表级」
   *
   * 【2026-12-03 三改·上一版判「模块」放过了一整个文件】
   *
   * 第二版判的是「**模块**里有没有清理函数进统一入口」。它跑出 12/12 全绿，
   * 可我随手量了一下 agents.json：
   *     bySession            2061 键 / 2056 死（99.8%）
   *     groupBySession       7204 键 / 7173 死（99.6%）
   *     groupEnabledBySession  45 键 /   36 死（80.0%）   ← 一张都没被清过
   *     allowedBySession        1 键 /    0 死           ← 同上
   * 哨兵因为「agents.mjs 里有 forgetAgentSession」就整份放过了，
   * 而那个函数当时只清了两张表。
   *
   * 这就是「按模块判」的漏洞：**一个文件里有多张表时，清了一张就算过** ——
   * 而这张文件恰恰是死键最多的地方。这个漏洞是我自己在同一轮里造出来的
   * （第一版忘了清 groupEnabledBySession），所以判据必须升到表级。
   * ══════════════════════════════════════════════════════════════ */
  const missingTables = [];
  for (const m of keyedModules) {
    const usable = m.cleanupFns.filter(inUnifiedEntry);
    if (!usable.length) continue;      // 模块级已经报过
    /* 把该模块所有「清理函数」的函数体拼起来，看每张表的删除动作在不在 */
    const bodies = usable.map((fn) => {
      const at = m.code.search(new RegExp('export\\s+function\\s+' + fn + '\\s*\\('));
      if (at < 0) return '';
      /* 切到下一个 export 或文件尾，别把别的函数也算进来 */
      const rest = m.code.slice(at + 10);
      const nxt = rest.search(/\nexport\s/);
      return nxt > 0 ? rest.slice(0, nxt) : rest;
    }).join('\n');
    for (const t of m.tables) {
      /* 认两种写法：
       *  · `delete data.bySession[sid]`（直接删）
       *  · 在循环名单里出现 `'bySession'`（像 forgetAgentSession 那样列表清） */
      const direct = new RegExp('delete\\s+[A-Za-z0-9_$.]*\\b' + t + '\\s*\\[').test(bodies);
      const listed = new RegExp("['\"]" + t + "['\"]").test(bodies);
      if (!direct && !listed) missingTables.push(m.file + ' → ' + t);
    }
  }
  ok('⑥★ 模块里**每一张**按会话存的表都被清到（不是「这个文件里有清理函数」就算过）',
    missingTables.length === 0,
    missingTables.length ? '没清到：' + missingTables.slice(0, 8).join(' ｜ ') : '逐表核对通过 ✓');
  let totalTables = 0;
  for (const m of keyedModules) totalTables += m.tables.length;
  /* 门槛取 15 = 当前实测值。定这个数的意思不是「必须正好 15」，
   * 而是「扫描别在没人注意的时候退化成扫不到」—— 少了就说明正则或遍历坏了。 */
  ok('⑥★ 至少逐表核到 15 张（少于这个数说明扫描退化了）', totalTables >= 15,
    '实际核到 ' + totalTables + ' 张');
  note('逐表清单：' + keyedModules.map((m) => m.file.replace('src/', '') + '[' + m.tables.join(',') + ']').join('  '));

  /* ── 逐张核对已知表（这一份现在是「附加确认」，不是唯一判据） ── */
  let checkedTables = 0;
  for (const [file, fn] of Object.entries(KNOWN_SESSION_TABLES)) {
    checkedTables += 1;
    const inList = new RegExp('\\b' + fn + '\\s*\\(').test(FN);
    ok('⑥' + file + ' → ' + fn + ' 在统一入口里', inList,
      inList ? '' : '这张表以会话 id 为键，删会话却没清它 —— id 复用就串账');
  }
  ok('⑥已知表至少核到 13 张', checkedTables >= 13, '实际 ' + checkedTables);

  /* ══════════════════════════════════════════════════════════════
   * ★ 第三层升级：从「表」提到「按会话命名的文件 / 目录」
   *
   * 【2026-12-03 五改·哨兵只认「表」，漏了整整一种存储形态】
   *
   * 上面那三层（模块 → 表）判的全是 `x[sessionId] =` 这种**下标赋值**。
   * 可状态还有另一种存法：**拿会话 id 拼文件名** ——
   *     join(DIR, sidSafe(sessionId) + '.json')       // inbox
   *     join(DIR, `${sessionId}.jsonl`)               // peer 信箱
   *     join(config.dataDir, '.state', 'worker-trace', sessionId)   // worker 轨迹
   * 这种存法里**一个 `[sessionId]` 都没有**，所以哨兵一张都看不见。
   *
   * 实测同一台机器的代价（活会话只剩 1 个）：
   *     .state/peers          38 个文件 → 38 个死（peer.mjs 连清理函数都没有）
   *     .state/worker-trace   17 个目录 → 17 个死（reap 只收 worker 不删目录）
   *
   * 危害比「表」还重：peers 里躺着的是**信**，带发信人身份和一句指令。
   * 实测（隔离目录）会话 id 复用后，新会话 takeMail 拿到的是
   * 「主人让你把桌面上的报告删掉」—— 而且信上署名是小鲸。这不是残留一个数字，
   * 是**一句冒名的话**。
   *
   * 判据形状：模块里出现「用 sessionId 拼路径」→ 必须有一个进统一入口的清理函数。
   * 每轮只取判据要用的两项（记忆第 46 条：探测要轻）。
   * ══════════════════════════════════════════════════════════════ */
  const perFileModules = [];
  for (const f of walkMjs(SRCDIR)) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    if (rel === 'src/server.mjs') continue;
    const code = stripCode(fs.readFileSync(f, 'utf8'));
    /* 「用会话 id 拼路径」的三种写法：
     *   · join/resolve(..., sessionId ...)          —— 直接拼
     *   · sidSafe(sessionId) / segDir(sid) 这类转发给 join 的包装
     *   · `<key>.json` 这种「拿变量当文件名」再交给 DIR 常量 ——
     *     `plan.mjs` 就是这么写的（`fileFor(key)` 里 `join(DIR, safe + '.json')`），
     *     **函数体里一个 sessionId 都没有**，所以前两种写法一条都扫不到它。
     *     实测代价：`.state/plan/` 98 个文件 / 38 个 key 全死 / 10.1MB，
     *     而且它是这一轮所有「按会话命名」的地方里体积最大的一处。 */
    const buildsPath =
      /(?:join|resolve)\s*\([^)]*(?:sessionId|sid)[^)]*\)/i.test(code) ||
      /(?:sidSafe|segDir|boxPath|dirFor|pathFor|stateFile|workerTraceDir|fileFor|txtFileFor|boardFileFor)\s*\(\s*(?:sessionId|sid|key)/i.test(code);
    if (!buildsPath) continue;
    const cleanupFns = [...code.matchAll(/export\s+function\s+((?:forget|clear|drop)[A-Za-z0-9_]*)/g)]
      .map((m) => m[1]);
    perFileModules.push({ file: rel, cleanupFns });
  }
  ok('⑥★★ 「按会话 id 拼路径」的模块也被扫到了（不是只扫下标赋值）',
    perFileModules.length >= 8,
    '扫到 ' + perFileModules.length + ' 个 —— 少于 8 说明这一层扫描写坏了');

  /* 排除项：这些模块虽然用 sessionId 拼路径，但**本身不落盘状态**
   * （拼的是「会话正文文件」的只读路径、或者纯内存的 Map 键）。
   * 每加一个都要在这里写清楚为什么，否则这条哨兵会被白名单喂废（记忆第 27f 条）。
   *
   * 注意：这里说「已进统一入口」的，下面有一条反向自证会去核 ——
   * 第一版我把 inbox 和 tools 都写了「已进统一入口」，**当场被抓出来**：
   * `clearInbox` 只在 /api/stop 时清（那是「这一轮停手」，不是「删会话」），
   * `dropSubagentDepth` 压根是子 Agent 深度计数器，跟持久状态无关。 */
  const PER_FILE_EXEMPT = new Map([
    ['src/borrowed-tools-defs.mjs', '只读 .state/sessions/<sid>.json 会话正文，不写自己的状态'],
    ['src/compact-core.mjs', '图片目录由 slim 自己的 pruneSlimDir 管，有独立的条数硬闸'],
    ['src/compress.mjs', '只读会话正文算压缩比，不落状态'],
    ['src/folded.mjs', 'clearSession 已进统一入口（见上表清单）'],
    ['src/inbox.mjs', 'forgetInbox 已进统一入口（见上表清单）；clearInbox 那条是 /api/stop 用的，两件事'],
    ['src/outbox.mjs', '文件名是 sha1(路径+mtime) 不是会话 id；孤儿反扫活会话正文判（MEMORY 35 条），实测 146/146 全保护住'],
    ['src/peer.mjs', 'forgetSessionPeer 已进统一入口（见上表清单）'],
    ['src/persona-store.mjs', 'pDir()/indexFile() 的 _scope 是人设库名（whale/xiaoyu），按会话那层在 persona-sessions.json，已由 clearSessionPersona 清'],
    ['src/rewind.mjs', '回退只写工作区文件，不按会话存状态'],
    ['src/selfwake.mjs', '自唤醒状态每次 startSelfwake 都按活会话重算，残留不影响语义'],
    ['src/team.mjs', 'forgetWorkerTrace 已进统一入口（见上表清单）'],
    ['src/tools.mjs', 'forgetToolOut 已进统一入口（见上表清单）'],
    ['src/tools-image.mjs', '最近一张图存在会话记录自身的 _lastImage 字段（sessions-core 的会话文件删掉就一起没了），工具自己不再按会话存盘；这里的 resolve(sid) 只是解析主人给的参考图路径'],
    ['src/workspace.mjs', '工作区目录是主人要留的，删会话不删文件（MEMORY 35 条同款）'],
  ]);
  const missingPerFile = perFileModules
    .filter((m) => !PER_FILE_EXEMPT.has(m.file))
    .filter((m) => !m.cleanupFns.some(inUnifiedEntry))
    .map((m) => m.file);
  ok('⑥★★ 每个「按会话 id 拼路径」的模块都有清理函数进统一入口（或写清豁免理由）',
    missingPerFile.length === 0,
    missingPerFile.length
      ? '没清理也没写理由：' + missingPerFile.join(' ｜ ')
      : '共 ' + perFileModules.length + ' 个模块，' + PER_FILE_EXEMPT.size + ' 个已豁免并写明理由 ✓');
  /* 反向自证：豁免表里写「已进统一入口」的，那个函数必须**真在**统一入口里 ——
   * 否则豁免表就变成了「随口写一句就放行」的通行证。 */
  const falselyExempt = [];
  for (const [file, why] of PER_FILE_EXEMPT) {
    if (!why.includes('已进统一入口')) continue;
    const mod = perFileModules.find((m) => m.file === file);
    if (!mod) { falselyExempt.push(file + '（模块都没扫到）'); continue; }
    if (!mod.cleanupFns.some(inUnifiedEntry)) falselyExempt.push(file + '（没有函数进统一入口）');
  }
  ok('⑥★★ 豁免表里写「已进统一入口」的，那个函数必须真在里面（不然豁免就是通行证）',
    falselyExempt.length === 0,
    falselyExempt.length ? '名不副实：' + falselyExempt.join(' ｜ ') : '全部名实相符 ✓');
  note('按会话拼路径的模块：' + perFileModules.map((m) => m.file.replace('src/', '')).join('  '));

  /* ── 逐张核对已知表（这一份现在是「附加确认」，不是唯一判据） ── */
  const badBody = "function forgetEverythingAboutSession(id){ step('x',()=>trashMemory(id)); }";
  const missCount = Object.values(KNOWN_SESSION_TABLES).filter(
    (fn) => !new RegExp('\\b' + fn + '\\s*\\(').test(badBody),
  ).length;
  ok('⑥哨兵抓得住「只剩一条」的残缺清单', missCount >= 12, '抓到 ' + missCount + ' 条缺');

  /* ── 反向自证 2（最关键）：扫描判据必须抓得住一个「真以会话为键、但没有清理函数」的模块。
   * 没有这一条，上面那个 missing.length === 0 可能只是「扫描根本没命中」。 */
  const FAKE = '\nconst p = "fake-session-table.json";\nfunction f(map, sessionId) { map[sessionId] = 1; }\n';
  const fakeCode = stripCode(FAKE);
  const fakeKeyed = /\[\s*(?:String\(\s*)?(?:sessionId|sid)(?:\s*\))?\s*\]\s*=/.test(fakeCode);
  const fakeFiles = [...fakeCode.matchAll(/['"]([A-Za-z0-9_.-]+\.json)['"]/g)].map((m) => m[1]);
  const fakeCleanup = [...fakeCode.matchAll(/export\s+function\s+((?:forget|clear|drop)[A-Za-z0-9_]*)/g)];
  ok('⑥扫描判据抓得住「按会话键写 + 有状态文件 + 没清理函数」的模块',
    fakeKeyed && fakeFiles.length > 0 && fakeCleanup.length === 0,
    'keyed=' + fakeKeyed + ' files=[' + fakeFiles.join(',') + '] cleanup=' + fakeCleanup.length);

  /* 顺带证明「.js 不会被当成状态文件名」—— 第一版的正则把 .js 也吃了，
   * 于是自证样本本身 miss 掉，那条自证一直是假绿。 */
  const jsOnly = stripCode("\nconst q = 'after-restart.js';\nfunction g(map, sid) { map[sid] = 1; }\n");
  const jsFiles = [...jsOnly.matchAll(/['"]([A-Za-z0-9_.-]+\.json)['"]/g)].map((m) => m[1]);
  ok('⑥状态文件名只认 .json，不会把 .js 也算进来', jsFiles.length === 0,
    '误吃到了 [' + jsFiles.join(',') + ']');

  /* 反向自证 3：注释里写着「x[sessionId] =」不许被当成缺陷（MEMORY 16 条） */
  const COMMENT_ONLY = "\n/* 这里曾经写 map[sessionId] = 1，现在不用了 */\n// map[sessionId] = 2\nconst q = 'only-comment.json';\nexport function forgetX() {}\n";
  const cCode = stripCode(COMMENT_ONLY);
  const commentKeyed = /\[\s*(?:String\(\s*)?(?:sessionId|sid)(?:\s*\))?\s*\]\s*=/.test(cCode);
  ok('⑥注释里的「map[sessionId] =」不会被误判成真缺陷', !commentKeyed);
}

/* ══════════════════════════════════════════════════════════════
 * ★ 第四层：**一个会话一堆文件**（id 当文件名前缀）
 *
 * 【2026-12-04 六改·前三层一条都扫不到它】
 *
 * 前三层判的是：① 表（`x[sessionId] =`）② 每张表都被清到
 * ③ 用 id 拼**精确文件名**（`join(DIR, sidSafe(sessionId) + '.json')`）。
 *
 * 可会话在 `.state/sessions/` 里从来不只有一个文件。同一个 id 后面还挂着：
 *     <id>.json.bak-emptysummary-<时间戳>     压缩摘要前留的底
 *     <id>.json.bak-<reason>-<数字>            各种清理/修复前留的底
 *     <id>.1415-anti-pollution.bak.json        旧版防污染的备份
 *     .tmp-<id>.json-<数字>                    写盘用的临时名
 * 这类文件里，**源码上根本看不出 sessionId 参与了拼装** —— 它是「id 打头 +
 * 一个连字符/句点 + 长串后缀」，路径在运行时才成形。
 *
 * 实测主人这台机器（51 个活会话）：
 *   sessions/ 共 115 个条目，正经会话文件 51 个，**另外 64 个是残留、合计 51.9MB**
 *   （比全部正文 22.3MB 还多一倍多），其中归到已删会话名下的 18 个 / 25.2MB。
 *
 * 判据形状：**`deleteSession` 必须按前缀扫一遍**，而不是只 rename 那一个精确文件。
 * 这一条不做「扫全库找谁拼了 id 前缀」的宽判据 —— 那种写法会把
 * `${id}.json` / `${id}.md` 这些**正当的单文件**全扫进来，豁免表会立刻废掉
 * （记忆第 27f 条：宽判据 + 白名单 = 等于没判）。
 * 只钉一件事：**删会话那个函数里，有没有「按前缀枚举 + 搬走」这一步。**
 *
 * 反向自证在下面 ⑤ 段，用一份残缺样本撞一次。
 * ══════════════════════════════════════════════════════════════ */
console.log('\n── ⑦ 一个会话一堆文件（id 当文件名前缀）──');
{
  let core = '';
  try { core = fs.readFileSync(path.join(ROOT, 'src', 'sessions-core.mjs'), 'utf8'); } catch { core = ''; }
  const coreCode = strip(core);
  const delBody = (() => {
    const at = coreCode.indexOf('export function deleteSession');
    if (at < 0) return '';
    let depth = 0; let started = false;
    for (let i = at; i < coreCode.length; i += 1) {
      const c = coreCode[i];
      if (c === '{') { depth += 1; started = true; }
      else if (c === '}') { depth -= 1; if (started && depth === 0) return coreCode.slice(at, i + 1); }
    }
    return '';
  })();
  ok('⑦deleteSession 找得到（不然这一层没东西可判）', delBody.length > 100,
    '抓到的函数体 ' + delBody.length + ' 字');

  /* 关键判据：函数体里必须出现「拿 id 拼一个**前缀**，再枚举目录」这两件事。
   * 只认 renameSync 那一个精确文件 = 派生物全留原地（这就是改之前的样子）。 */
  const hasPrefixScan = /\.(?:startsWith|indexOf)\s*\(\s*prefix\s*\)|startsWith\s*\(\s*`\$\{\s*(?:id|sid)\s*\}\./.test(delBody);
  const hasReadDir = /readdirSync\s*\(/.test(delBody);
  ok('⑦删会话时**按前缀枚举**目录（不是只搬走那一个精确文件）', hasPrefixScan && hasReadDir,
    hasPrefixScan ? (hasReadDir ? '' : '有前缀判据但没枚举目录') : '没有前缀判据 —— 派生物会全留原地');

  /* 边界：判据不许写成 `name.includes(id)`。id 是短串（`smwf26` 这种），
   * includes 会误伤 id 里恰好含这个片段的**别的**会话 —— 那就成了删一个丢俩。 */
  const inclBad = /\b(?:name|f|n|file|it)\s*\.includes\s*\(\s*(?:id|sid)\s*\)/.test(delBody);
  ok('⑦★ 判据不许写成 includes(id)（短 id 会误伤别的会话）', !inclBad,
    /* 注意：这里只该在**失败时**给说明。写成固定字符串的话，
     * 通过的时候也会把「出现了 includes(id)」打印出来，读日志的人会以为红了。 */
    inclBad ? '出现了 includes(id) —— 必须改成「id 打头 + 紧跟分隔符」' : '');

  /* 软删语义：这些派生物要**搬进 .trash**，不是 rm 掉。
   * 主人还能不能恢复，全靠这一步。 */
  ok('⑦★ 派生物走软删（搬进 .trash），不是直接 rm',
    /renameSync\s*\([^)]*TRASH/i.test(delBody) && !/unlinkSync\s*\([^)]*name\s*\)/.test(delBody),
    '检查 renameSync → TRASH');

  /* 反向自证：拿「只搬精确文件」的残缺样本去撞，必须抓得住。
   * 这一条防的是「判据写宽了、什么都能过」。 */
  const badCore = strip(`
    export function deleteSession(id) {
      const f = fileFor(id);
      if (!existsSync(f)) return false;
      mkdirSync(TRASH, { recursive: true });
      renameSync(f, join(TRASH, id + '.json'));
      const last = getLastSessionId();
      return true;
    }
  `);
  const badHas = /\.(?:startsWith|indexOf)\s*\(\s*prefix\s*\)|startsWith\s*\(\s*`\$\{\s*(?:id|sid)\s*\}\./.test(badCore);
  ok('⑦残缺样本（只搬精确文件）会被抓出来', !badHas,
    badHas ? '宽松样本都判成合格 → 判据写坏了' : '');
  /* 再撞一次：样本里写了 includes(id)，边界判据必须抓到 */
  const badIncl = strip(`export function deleteSession(id){ for (const name of readdirSync(DIR)) { if (name.includes(id)) {} } }`);
  const inclHit = /\b(?:name|f|n|file|it)\s*\.includes\s*\(\s*(?:id|sid)\s*\)/.test(badIncl);
  ok('⑦残缺样本（写成 includes(id)）也会被抓出来', inclHit);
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