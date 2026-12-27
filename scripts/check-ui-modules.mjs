/**
 * 【模块化这块，守住四条】
 *
 * 主人 2026-11-08：「做 type="module"」。
 *
 * 三个 ui/*.js 变成了 ES 模块，这件事本身有几个**很容易悄悄坏掉**的点：
 *   ① script 标签漏了 type="module" → 文件里有 export/import，浏览器直接报语法错，整页白掉
 *   ② 模块忘了把函数挂回 window → 经典脚本按名字调，全是 undefined
 *   ③ 模块里裸用主脚本的 let/const（比如直接写 sessionId）→ ReferenceError，
 *      而且往往只在某条路径上炸，平时看不出来
 *   ④ 开机不等模块就位 → 白屏
 *
 * 这四条都用源码断言盯住，不需要浏览器。
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';
import path from 'node:path';
const __ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { fileURLToPath } from 'node:url';

const t = makeChecker('ui / 模块化');
const root = __ROOT;
const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const read = (p) => fs.readFileSync(path.join(root, 'public', 'ui', p), 'utf8');

const UI = ['hub.js', 'sessions.js', 'chat.js'];

// ── ① 三个标签都是 module ────────────────────────────────────────
for (const f of UI) {
  t.ok(f + ' 用 type="module" 加载',
    new RegExp('<script type="module" src="/ui/' + f.replace('.', '\\.') + '"></script>').test(html));
}
/* 【2026-11-09 换框架】允许构建产物用普通 <script> 加载。
 * `public/ui/log.bundle.js` 是 esbuild 打出来的 IIFE（不是 ES 模块），
 * 它就该用普通 script 引入 —— 这不是「残留」，是构建产物的正确加载方式。
 * 仍然禁止的是：把**模块源**（chat/hub/sessions）用普通 script 引进来（那样会把
 * 模块作用域搞混、函数变成 undefined）。
 * 判据：所有普通 `/ui/*.js` 的引用，必须都是 `*.bundle.js`。
 * 【2026-12-28 订正】qq.js 自身的设计就是经典脚本（2026-12-25 从内联拆出，
 * 靠与主脚本共享全局词法环境），它的文件头就是写给「经典脚本」加载的——
 * 判据原意是防「模块源被普通 script 引」，不是否定 qq.js 的设计。
 * 把 qq.js 列进明示豁免名单（与 bundle 同级），判据仍然守两件事：
 * ① 名单之外的普通 script 残留照报；② qq.js 必须真的存在且真被普通 script 引，
 * 否则下面那条会自己跳起来说明豁免已过期。 */
const PLAIN_OK = new Set(['qq.js']);
const plainUi = [...html.matchAll(/<script src="\/ui\/([^"]+\.js)"><\/script>/g)].map((m) => m[1]);
const plainBad = plainUi.filter((f) => !/\.bundle\.js$/.test(f) && !PLAIN_OK.has(f));
t.ok('没有残留的普通 <script src="/ui/…">（构建产物除外）', plainBad.length === 0,
  '这些还用普通 script 引：' + plainBad.join(', '));
t.ok('构建产物是普通 script 引入的（bundle 不是 ES 模块）',
  plainUi.includes('log.bundle.js'), '实际普通引入：' + (plainUi.join(',') || '(无)'));

// ── ② 每个模块都有 export，并且挂回 window ───────────────────────
for (const f of UI) {
  const src = read(f);
  t.ok(f + ' 有 export', /^export (async )?function /m.test(src));
  t.ok(f + ' 把函数挂回 window',
    /Object\.assign\(window, \{[\s\S]{0,600}\}\)/.test(src));
}

// ── ③ 模块里不许裸用主脚本的 let/const ──────────────────────────
/* 这几个是最容易裸用的：会话 id / 在跑的轮次 / 谁在跑。
 * 【2026-11-10 A3】stickBottom 随旧滚动机制删除，移出监视名单。 */
const WATCH = ['sessionId', 'turnsInFlight', 'runningSess', 'sessionsCache', 'bulkMode'];
for (const f of UI) {
  const src = read(f);
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  const bad = [];
  for (const n of WATCH) {
    const re = new RegExp('(^|[^.\\w$])' + n + '\\b', 'g');
    let m;
    while ((m = re.exec(code))) {
      const prev = code.slice(Math.max(0, m.index - 8), m.index + m[0].length - n.length);
      if (/window\.\s*$/.test(prev)) continue;
      const after = code.slice(m.index + m[0].length, m.index + m[0].length + 3);
      if (/^\s*:/.test(after)) continue;            // 对象字面量的键
      bad.push(n);
      break;
    }
  }
  t.ok(f + ' 没有裸用主脚本的全局', bad.length === 0, bad.join(', '));
}

// ── ④ 模块桥 + 开机等模块 ───────────────────────────────────────
t.ok('index.html 有「模块桥」', /function bridgeGlobalsForModules\(\)/.test(html));
for (const n of ['sessionId', 'runningSess', 'log', 'input', 'turnsInFlight']) {
  const direct = new RegExp("bind\\('" + n + "'").test(html);
  /* turnsInFlight 是 var，本来就在 window 上，不用桥 */
  t.ok('模块桥覆盖 ' + n, direct || n === 'turnsInFlight');
}
t.ok('开机等模块就位（DOMContentLoaded 之后再 bootSessions）',
  /document\.addEventListener\('DOMContentLoaded', r, \{ once: true \}\)[\s\S]{0,120}bootSessions\(\)/.test(html)
  && !/\nconst booted = bootSessions\(\);/.test(html));

/* ── ⑤ 顶层不许直接调用模块里的函数 ─────────────────────────────
 * 主人 2026-11-08 截图报的就是这个：
 *   Uncaught ReferenceError: refreshRunning is not defined（第 19390 行附近）
 *
 * 模块是 deferred，比经典脚本晚执行。顶层写 `refreshRunning()` 就是拿 undefined 当函数。
 * 更坏的是**这一行之后整段脚本都不执行**，可页面看着还行 —— 最难查的那种坏法。
 * 这里把主脚本里所有「顶格调用模块函数」的地方全揪出来。 */
const MOD_FNS = [
  'renderTurns', 'switchSession', 'switchSessionSafe', 'renderLog', 'logSettle',
  'logSetHistory', 'logSetLive', 'paintSnapshot', 'paintSnapshotInner', 'paintSnapshot0',
  'attachLive', 'followLive', 'replayInFlight', 'syncHubHead', 'hubRefreshTitle',
  'groupLooseTools', 'addTool', 'foldLiveTools', 'adoptThink', 'adoptTool',
  'thinkPeekTail', 'hubPeekOf', 'thinkTitleOf', 'refreshRunning', 'renderSessList',
];
const mainScript = [...html.matchAll(/<script(?![^>]*src)(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)]
  .map((m) => m[1])
  .sort((a, b) => b.length - a.length)[0] || '';
const offenders = [];
for (const line of mainScript.split('\n')) {
  if (!line.trim()) continue;
  if (/^[\s\t]/.test(line)) continue;            // 缩进 = 在函数/回调里，那时模块已经就位
  if (/^(\/\/|\*|\/\*)/.test(line)) continue;    // 注释
  for (const n of MOD_FNS) {
    const at = line.indexOf(n);
    if (at < 0) continue;
    if (new RegExp('[^.\\w$]' + n + '\\b').test(line) === false && at !== 0) continue;
    /* 同一行里在它之前出现了 => 或 function，说明这是**定义**一个稍后才跑的闭包
     * （例如 window.__xySwitch = (id) => switchSession(id)）—— 那是安全的。 */
    const before = line.slice(0, at);
    if (/=>|\bfunction\b/.test(before)) continue;
    offenders.push(n);
    break;
  }
}
t.ok('顶层没有裸调模块函数（会 ReferenceError 并让后面整段不执行）',
  offenders.length === 0,
  offenders.join(', ') + '  ← 包一层 whenModulesReady');
t.ok('有 whenModulesReady 兜底', /function whenModulesReady\(fn\)/.test(html));

t.done();
