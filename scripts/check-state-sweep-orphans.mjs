import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * 孤儿记忆本回收（src/state-sweep.mjs 的 pruneWorkerFiles / pruneOrphans）守卫
 *
 * ── 为什么单独一条门禁 ──────────────────────────────────
 * `check-state-sweep-nonblocking.mjs` 守的是「启动不许同步卡」，一个字都没提
 * 「搬错东西」。而这两个函数会**改文件名 / 搬文件**，判据错了的后果是：
 * 主人下次打开会话，看到一本全新的空记忆本。
 *
 * 2026-12-03 挖出来的缺陷（和 mem-gc 同一个病）：
 *   **「读不到会话列表」和「真的一个会话都没有」被当成了同一件事。**
 *   空集合的语义是「所有会话都死了」，拿它去判孤儿 = 把在用的记忆本/名册
 *   一次性全搬走 / 全改名 .gone。
 *
 * 换句话：代码看起来在「跳过出问题的那个」，实际把「出问题」当成了「确定没有」。
 *
 * ── 怎么验 ────────────────────────────────────────────
 * 三个分支都用**注入**（patch 掉 fs.readdirSync，让被测代码真走到那条错误分支），
 * 不是复刻逻辑 —— 复刻只能证明「我理解的实现是对的」。
 *   ① 读 sessions 抛错        → 不许动任何东西，且必须标 unknownLive
 *   ② 读成功但 0 个 .json     → 同上（这才是最容易漏的那支）
 *   ③ 反例：会话确实在时      → 孤儿照样要清（保护不许变成「永远不干活」）
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

/* ── 隔离数据目录（必须 import 之前设，config 在加载时读环境变量） ── */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-sweep-orphan-'));
process.env.MINI_AGENT_DATA = DIR;
const S = (...p) => path.join(DIR, '.state', ...p);

/**
 * 真实目录指纹 —— 但**允许应用自己在写的热文件变化**。
 *
 * 【2026-12-03 修·这条判据自己差点变成假红】
 * 第一版是把整个 .state 的 (文件数, 总字节) 前后一比、必须完全相同。
 * 实测跨轮次出现过 58387 文件 / 5271452901 → 5271453105，
 * 文件数一模一样、只多 204 字节。查出来是 `harness-metrics.jsonl`
 * 被 `src/harness/telemetry.mjs` 追加了一行 —— 那是**主人正在跑的 Electron 应用
 * 自己写的**，跟门禁一点关系都没有。
 *
 * 如果把「总数必须一模一样」当判据，应用每写一行就误报一次盘被动了。
 * 所以改成：**逐个文件记账，只允许白名单里的热文件变；其它任何一个字节变化都算红，
 * 并指出是哪个文件**。这样既不误报，也不放过真的串写。
 */
const HOT_FILES = new Set([
  '.state/harness-metrics.jsonl',   // 每轮对话追加一行（telemetry.mjs）
  '.state/diag.log',                // 启动/健康体检追加
  '.state/console.log',             // Electron 主进程控制台
  '.state/boot.log',
]);
function fingerprint(p) {
  const map = new Map();
  (function walk(d) {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const fp = path.join(d, e.name);
      if (e.isDirectory()) walk(fp);
      else {
        try { map.set(path.relative(p, fp).replace(/\\/g, '/'), fs.statSync(fp).size); } catch {}
      }
    }
  })(p);
  return map;
}
/** 返回「非白名单文件里的差异」清单，空数组 = 一个字都没被碰 */
function diffIgnoringHot(before, after) {
  const out = [];
  for (const [k, v] of before) {
    if (HOT_FILES.has(k)) continue;
    if (!after.has(k)) out.push('消失: ' + k);
    else if (after.get(k) !== v) out.push('大小变了: ' + k + ' ' + v + ' → ' + after.get(k));
  }
  for (const k of after.keys()) {
    if (HOT_FILES.has(k)) continue;
    if (!before.has(k)) out.push('新增: ' + k);
  }
  return out;
}

const REAL_STATE = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state');
const realBefore = fs.existsSync(REAL_STATE) ? fingerprint(REAL_STATE) : null;

const SW = await import(pathToFileURL(path.join(ROOT, 'src', 'state-sweep.mjs')).href);
const origReaddirSync = fs.readdirSync.bind(fs);

console.log('一、准备隔离场景');
{
  fs.mkdirSync(S('sessions'), { recursive: true });
  fs.writeFileSync(S('sessions', 'liveA.json'), JSON.stringify({ id: 'liveA' }), 'utf8');

  /* worker 名册：liveA 是在用会话，ghostW 是真孤儿 */
  fs.mkdirSync(S('task-workers'), { recursive: true });
  fs.writeFileSync(S('task-workers', 'liveA.json'), '{"id":"liveA"}', 'utf8');
  fs.writeFileSync(S('task-workers', 'ghostW.json'), '{"id":"ghostW"}', 'utf8');

  /* 记忆本：liveA 在用，ghostM 是真孤儿 */
  fs.mkdirSync(S('memory'), { recursive: true });
  fs.writeFileSync(S('memory', 'liveA.md'), 'LIVE-MEMORY-MUST-NOT-MOVE', 'utf8');
  fs.writeFileSync(S('memory', 'ghostM.md'), 'ORPHAN-MEMORY', 'utf8');

  const { config } = await import(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href);
  ok('隔离目录生效（config.dataDir 就是临时目录，不碰主人的库）',
    path.resolve(config.dataDir) === path.resolve(DIR),
    'dataDir=' + config.dataDir + ' DIR=' + DIR);
  ok('两个被守护的函数都在（别把名字改了门禁却还是绿的）',
    typeof SW.pruneWorkerFiles === 'function' && typeof SW.pruneOrphans === 'function');
}

console.log('\n二、正常情况：在用的不许动，真孤儿要清');
{
  const rw = SW.pruneWorkerFiles({ dryRun: false });
  ok('worker 名册：真孤儿被判出来了', rw.moved === 1 && rw.files[0] === 'ghostW.json',
    'moved=' + rw.moved + ' files=' + JSON.stringify(rw.files));
  ok('worker 名册：没标 unknownLive（这一轮是可信的）', !rw.unknownLive);
  ok('worker 名册：在用会话的名册一个字没动', fs.existsSync(S('task-workers', 'liveA.json')));
  ok('worker 名册：孤儿被改名 .gone 而不是删掉（还能捞回来）',
    fs.existsSync(S('task-workers', 'ghostW.json.gone')) && !fs.existsSync(S('task-workers', 'ghostW.json')));

  const ro = SW.pruneOrphans({ dryRun: false });
  ok('记忆本：真孤儿被搬走', ro.moved === 1 && ro.files[0] === 'ghostM.md',
    'moved=' + ro.moved + ' files=' + JSON.stringify(ro.files));
  ok('记忆本：没标 unknownLive', !ro.unknownLive);
  ok('记忆本：在用会话的那本还在', fs.existsSync(S('memory', 'liveA.md')));
  ok('记忆本：孤儿的进了回收站（不是删掉）', fs.existsSync(S('memory', 'ghostM.md')) === false
    && ro.trash && fs.existsSync(path.join(ro.trash, 'ghostM.md')));
}

console.log('\n三、读 sessions 抛错 → 一个字都不许动');
{
  /* 先把二里改掉的东西复原，这样「没动」才有可判据 */
  fs.renameSync(S('task-workers', 'ghostW.json.gone'), S('task-workers', 'ghostW.json'));
  fs.renameSync(path.join(S('memory', '.trash'), fs.readdirSync(S('memory', '.trash'))[0],
    'ghostM.md'), S('memory', 'ghostM.md'));

  let hits = 0;
  fs.readdirSync = function (p, ...rest) {
    const s = String(p).replace(/\\/g, '/');
    if (s.endsWith('/.state/sessions')) {
      hits++;
      const e = new Error('EPERM: scandir ' + p);
      e.code = 'EPERM';
      throw e;
    }
    return origReaddirSync(p, ...rest);
  };
  let rw;
  let ro;
  let crashed = null;
  try {
    rw = SW.pruneWorkerFiles({ dryRun: false });
    ro = SW.pruneOrphans({ dryRun: false });
  } catch (e) { crashed = e; }
  finally { fs.readdirSync = origReaddirSync; }

  ok('注入真的生效了（sessions 目录抛过错）', hits > 0, 'hits=' + hits);
  ok('读不到会话列表时没有崩', !crashed, crashed && crashed.message);
  ok('worker 名册：一个都没改名', fs.existsSync(S('task-workers', 'liveA.json'))
    && fs.existsSync(S('task-workers', 'ghostW.json')) && rw && rw.moved === 0,
    'moved=' + (rw && rw.moved));
  ok('worker 名册：明确标了 unknownLive（不许伪装成「没有孤儿」）', rw && rw.unknownLive === true);
  ok('记忆本：一本都没搬', fs.existsSync(S('memory', 'liveA.md')) && fs.existsSync(S('memory', 'ghostM.md'))
    && ro && ro.moved === 0, 'moved=' + (ro && ro.moved));
  ok('记忆本：明确标了 unknownLive', ro && ro.unknownLive === true);
}

console.log('\n四、读成功但一个会话都没有 → 同样一个都不许动');
{
  /* 这才是最容易漏的：目录好好开着，就是那一刻没有 .json。
   * 空集合 = 「所有会话都死了」→ 全搬。
   * 注意不能只改名成 .json.bak 以外的花样：pruneWorkerFiles 的判据是
   * `endsWith('.json') && !includes('.bak')`，所以得真把文件搬出 sessions/。 */
  const parked = [];
  for (const f of fs.readdirSync(S('sessions'))) {
    const to = path.join(DIR, 'park-' + f);
    fs.renameSync(S('sessions', f), to);
    parked.push([to, S('sessions', f)]);
  }
  ok('场景造对了：那一刻 sessions/ 里真的一个 .json 都没有',
    fs.readdirSync(S('sessions')).length === 0);

  let rw;
  let ro;
  try {
    rw = SW.pruneWorkerFiles({ dryRun: false });
    ro = SW.pruneOrphans({ dryRun: false });
  } finally {
    for (const [from, to] of parked) { try { fs.renameSync(from, to); } catch {} }
  }

  ok('worker 名册：读成功但空 → 一个都没改名',
    fs.existsSync(S('task-workers', 'liveA.json')) && fs.existsSync(S('task-workers', 'ghostW.json'))
    && rw && rw.moved === 0, 'moved=' + (rw && rw.moved));
  ok('worker 名册：这一支也标 unknownLive', rw && rw.unknownLive === true);
  ok('记忆本：读成功但空 → 一本都没搬',
    fs.existsSync(S('memory', 'liveA.md')) && fs.existsSync(S('memory', 'ghostM.md'))
    && ro && ro.moved === 0, 'moved=' + (ro && ro.moved));
  ok('记忆本：这一支也标 unknownLive', ro && ro.unknownLive === true);
}

console.log('\n五、反例：会话确实在时，孤儿照样要清（保护不许变成「永远不干活」）');
{
  const rw = SW.pruneWorkerFiles({ dryRun: false });
  const ro = SW.pruneOrphans({ dryRun: false });
  ok('worker 名册照样清', rw.moved === 1 && wGone(), 'moved=' + rw.moved);
  ok('记忆本照样清', ro.moved === 1 && fs.existsSync(S('memory', 'ghostM.md')) === false,
    'moved=' + ro.moved);
  ok('这一轮没标 unknownLive', !rw.unknownLive && !ro.unknownLive);
  function wGone() { return fs.existsSync(S('task-workers', 'ghostW.json.gone')); }
}

console.log('\n六、源码层面的硬约束（防止以后有人改回去）');
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'state-sweep.mjs'), 'utf8');
  ok('两处「读不到」都返回 unknownLive',
    (src.match(/unknownLive: true/g) || []).length >= 4,
    '出现了 ' + (src.match(/unknownLive: true/g) || []).length + ' 次');
  ok('startHealthWatch 遇到 unknownLive 会说出来（不是静默当「没有孤儿」）',
    /if\s*\(\s*r\.unknownLive\s*\)[\s\S]{0,200}console\.log/.test(src));
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }

/* ── 隔离铁律：跑完逐个文件核对真实目录，除白名单热文件外一个字都不许变 ── */
try {
  const realAfter = fs.existsSync(REAL_STATE) ? fingerprint(REAL_STATE) : null;
  if (realBefore && realAfter) {
    const d = diffIgnoringHot(realBefore, realAfter);
    if (d.length) {
      console.log('\n★★ 真实 .state 被动了（不是白名单热文件的变化）：');
      d.slice(0, 20).forEach((x) => console.log('    · ' + x));
      if (d.length > 20) console.log('    · …… 共 ' + d.length + ' 处');
      fail++;
    } else {
      console.log('\n[隔离核对] 真实 .state 共 ' + realBefore.size + ' 个文件，除应用自己在写的热文件外无一变化');
    }
  }
} catch (e) { console.log('\n指纹核对失败: ' + e.message); fail++; }

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
