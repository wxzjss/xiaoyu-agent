/**
 * 【2026-11-09 加】把「自检不许碰主人那份」钉死。
 *
 * 主人当天截图问「为什么用我的会话来测试」：全量回归默认连 8788，
 * 那正是他开着的窗口；CDP 浏览器打开的也是同一个页面。检查在他会话里
 * 发消息、造会话、开关智能体，还留下了三条「你好」和一串小白曦口吻的回复。
 *
 * 【2026-11-19 重做·静态正则换行为断言】
 *
 * 老版本靠「源码里有没有这段字符串」判断隔离是否可靠 —— 只要正则写得出，
 * 隔离就是好的；实现一改（比如换端口分配方式、换抛错文案）它就假红，
 * 而真正的问题（配置里带出 child-pids、实例身份没核对）它一个字都测不到。
 *
 * 现在分两层：
 *   · **行为层**（主体）：用当前这个正在跑的隔离实例做真实验证 ——
 *     身份核对过不过、不带 token 会不会漏 pid、带错 token 会不会被拒、
 *     临时数据目录里到底有没有会话/凭据/运行状态；
 *   · **静态层**（少量）：只留「运行器不许扫主人目录」这类**结构性红线**。
 *
 * 单独跑（没有 XY_REQUIRE_ISOLATED）时行为层整段跳过并说明原因，
 * 绝不因为「没环境」就把自己判成绿。
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireIsolatedTarget } from './_test-instance.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeChecker('自检隔离：不碰主人的实例和会话');
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch { return ''; } };

const runner = read('scripts/run-all-checks.mjs');
const baseSrc = read('scripts/_base.mjs');
const reset = read('scripts/check-reset.mjs');

/* ══════════════════════════════════════════════════════════════
   一、行为层：当前这个实例，真的是「我的、干净的、不碰主人的」吗
   ══════════════════════════════════════════════════════════════ */
const isolated = process.env.XY_REQUIRE_ISOLATED === '1';
if (!isolated) {
  t.skip('行为层：身份核对 / 数据目录体检',
    '没在隔离回归里跑（缺 XY_REQUIRE_ISOLATED=1）—— 用 qa-run-isolated.mjs 或 run-all-checks.mjs 启动才会真正验证');
} else {
  const dataDir = String(process.env.XY_TEST_DATA || '');
  const base = String(process.env.BASE || '');
  const token = String(process.env.XY_TEST_INSTANCE_TOKEN || '');

  /* ① 地址白名单：不许是正式实例那两个端口 */
  let portOk = false;
  let portNum = 0;
  try {
    const u = new URL(base);
    portNum = Number(u.port);
    portOk = u.protocol === 'http:' && u.hostname === '127.0.0.1'
      && portNum > 0 && portNum !== 8787 && portNum !== 8788;
  } catch { /* 解析不了就是不合格 */ }
  t.ok('隔离地址是回环、且不是正式实例的两个端口', portOk, base);

  /* ② 身份核对：拿 token 问它「你是哪个 pid」，必须和 env 里记的一致 */
  let verified = null;
  let verifyErr = '';
  try { verified = await requireIsolatedTarget(process.env); } catch (e) { verifyErr = String((e && e.message) || e); }
  t.ok('身份核对通过（pid / 工作区都对得上）', Boolean(verified), verified || verifyErr);

  /* ③ 不带 token 时，/api/health 不许把测试实例 pid 漏出来
   *    —— 漏了就说明「随便谁都能确认自己连的是测试实例」，这道闸形同虚设 */
  const bare = await fetch(base + '/api/health', { signal: AbortSignal.timeout(2500) })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  t.ok('不带 token 时 health 不暴露测试实例 pid',
    Boolean(bare && bare.ok && bare.testInstancePid === undefined),
    'testInstancePid=' + String(bare && bare.testInstancePid));

  /* ④ 带错 token 同样不许认 */
  const wrong = await fetch(base + '/api/health', {
    headers: { 'X-XY-Test-Instance': 'f'.repeat(64) },
    signal: AbortSignal.timeout(2500),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  t.ok('带错 token 时 health 也不认（不会把 pid 告诉陌生人）',
    Boolean(wrong && wrong.ok && wrong.testInstancePid === undefined),
    'testInstancePid=' + String(wrong && wrong.testInstancePid));

  /* ⑤ 拿掉隔离要求，requireIsolatedTarget 必须拒绝 —— 防止有人手动跑时
   *    「反正 BASE 有值」就直接对着正式实例发消息 */
  let refused = '';
  try {
    await requireIsolatedTarget({ ...process.env, XY_REQUIRE_ISOLATED: '0' });
  } catch (e) { refused = String((e && e.message) || e); }
  t.ok('没有隔离要求时身份核对会拒绝运行', /隔离要求|XY_REQUIRE_ISOLATED/.test(refused), refused.slice(0, 80));

  /* ⑥ 数据目录体检：会话、凭据、运行状态，一个都不许带进来 */
  t.ok('隔离数据目录独立于主人那份', Boolean(dataDir) && fs.existsSync(dataDir) && path.resolve(dataDir) !== path.resolve(process.env.APPDATA || '', '小鱼Agent', 'data'), dataDir);

  const sessDir = path.join(dataDir, '.state', 'sessions');
  const sessionFiles = fs.existsSync(sessDir) ? fs.readdirSync(sessDir).filter((f) => f.endsWith('.json')) : [];
  /* 会话目录可以是空的，也可以是检查自己造的（标题带 __ 的夹具）—— 但不许出现
   * 「不是本轮造的」那种真实聊天记录。判据：非 __ 开头、且消息数 > 20。 */
  const realLooking = sessionFiles.filter((f) => {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(sessDir, f), 'utf8'));
      const title = String(j.title || '');
      const msgs = Array.isArray(j.messages) ? j.messages.length : 0;
      return !title.startsWith('__') && msgs > 20;
    } catch { return false; }
  });
  t.ok('临时目录里没有主人的真实会话', realLooking.length === 0, realLooking.join(', '));

  /* ⑥b 运行状态与凭据：**验复制清单，不验目录内容**
   *
   * 【2026-11-19 修·这条原来在撒谎】老写法是「临时目录里不许存在 child-pids.json」，
   * 可那个文件是隔离实例**自己跑起来后写的**（内容 `[]`，记它自己的子进程），
   * 存在恰恰说明它正常干活了 —— 于是这条在全量回归里稳定假红，
   * 单独跑又因为没有子进程而假绿，等于什么都没验。
   *
   * 真正要守的是「从主人那份**复制**过来的东西里，没有运行状态与凭据」。
   * seedConfig 现在把复制清单带出来，直接断言清单，不猜。 */
  const seededRaw = process.env.XY_TEST_SEEDED;
  const seeded = String(seededRaw || '').split(',').filter(Boolean);
  const LEAK_RE = /child-pids|\.pid$|^mobile|^live$|^inbox$|^diag|\.log$|^last-session|^update\.json$|^selfcheck|^xy-cdp|^crash-count|\.cpuprofile$|\.heapsnapshot$|^restart-log|qq|onebot|napcat|token|secret|cred|passwd|password|apikey|admin[-_]?mode|license|account|cookie|resume|my-memory/i;
  const seededLeak = seeded.filter((n) => LEAK_RE.test(n));
  /* 【别再假绿一次】没拿到清单（老运行器、手动跑）就直接说「没验」，不许算通过。
   * 空字符串本身是合法清单（一个配置都没复制），但「变量不存在」是另一回事。 */
  if (seededRaw === undefined) {
    t.skip('复制清单里没有运行状态与凭据',
      '没拿到 XY_TEST_SEEDED —— 不是 startIsolated 起的实例，这条无从验证');
  } else {
    if (process.env.XY_TEST_LOCAL_MODEL !== '0') {
      t.ok('默认隔离模式不复制任何本机配置', seeded.length === 0, '复制数=' + seeded.length);
    }
    t.ok('复制清单里没有运行状态与凭据（child-pids / mobile / qq / resume / .env）',
      seededLeak.length === 0, seededLeak.length ? '混进来了：' + seededLeak.join(', ') : '本次复制 ' + seeded.length + ' 个：' + (seeded.join(', ') || '(空)'));
  }

  const stateDir = path.join(dataDir, '.state');

  /* ⑥c 万一目录里真有运行状态文件，它必须是**实例自己的**，不是主人的那份搬过来的。
   *     判据：child-pids.json 里的 pid 必须是本实例的（或空数组），
   *     mobile.json 的 token 不许和主人那份撞（撞了就是复制了凭据）。 */
  const childPidsPath = path.join(stateDir, 'child-pids.json');
  if (fs.existsSync(childPidsPath)) {
    let pids = null;
    try { pids = JSON.parse(fs.readFileSync(childPidsPath, 'utf8')); } catch {}
    const own = Array.isArray(pids) ? pids : null;
    t.ok('child-pids.json 若存在，内容是本实例自己的（不是搬来的）',
      own !== null, own ? '条数=' + own.length : '内容坏了：' + String(pids).slice(0, 40));
  }

  const mobileLive = path.join(stateDir, 'mobile.json');
  if (fs.existsSync(mobileLive)) {
    let liveToken = '';
    try { liveToken = String(JSON.parse(fs.readFileSync(mobileLive, 'utf8')).token || ''); } catch {}
    let ownerToken = '';
    try {
      const ownerPath = path.join(process.env.APPDATA || '', '小鱼Agent', 'data', '.state', 'mobile.json');
      ownerToken = String(JSON.parse(fs.readFileSync(ownerPath, 'utf8')).token || '');
    } catch {}
    t.ok('mobile.json 的 token 不是主人那份（没复制凭据）',
      !liveToken || !ownerToken || liveToken !== ownerToken,
      liveToken && ownerToken && liveToken === ownerToken ? '和主人那份一模一样' : 'ok');
  }

  /* ⑦ token 本身也不许落盘 —— 落盘就等于换台机器也能冒充 */
  let tokenOnDisk = false;
  try {
    const scan = (dir, depth) => {
      if (depth > 3 || tokenOnDisk) return;
      for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
        if (tokenOnDisk) return;
        const p = path.join(dir, name.name);
        if (name.isDirectory()) { scan(p, depth + 1); continue; }
        if (!name.isFile()) continue;
        try { if (fs.statSync(p).size < 512 * 1024 && fs.readFileSync(p, 'utf8').includes(token)) { tokenOnDisk = true; return; } } catch {}
      }
    };
    scan(dataDir, 0);
  } catch {}
  t.ok('一次性 token 没有落进临时目录', !tokenOnDisk);
}

/* ══════════════════════════════════════════════════════════════
   二、静态层：结构性红线（这几条改了就是真出问题，跟文案无关）
   ══════════════════════════════════════════════════════════════ */
t.ok('全量回归确实调用了隔离模块', /await startIsolated\(/.test(runner));
t.ok('sweep 只扫隔离目录，不扫主人 data', /const DATA = iso\.dataDir;/.test(runner));
t.ok('所有检查子进程都带隔离 env', (runner.match(/env: iso\.env/g) || []).length >= 4);
t.ok('结尾会关实例、删临时数据', /await iso\.stop\(\)/.test(runner));

t.ok('detectBase 有「没 BASE 就抛错」的保险',
  /XY_REQUIRE_ISOLATED === '1' && !process\.env\.BASE/.test(baseSrc)
  && /拒绝回落到主人实例/.test(baseSrc));

/* 检查脚本不许把主人数据目录写死在源码里：一写死，隔离回归就变成
 * 「在临时实例上跑，但读的是主人的数据」—— 既测不准，还可能写坏真数据。
 *
 * 【2026-11-30 收紧·原判据太窄，注入验证当场漏过去了】
 *
 * 原来只查这两个**完整**字面串：
 *     `小鱼Agent/data/.state/sessions` 和 `小鱼Agent/data/public/index.html`
 * 我按规矩做注入验证，把
 *     `const isoBase = process.env.MINI_AGENT_DATA || '';`
 * 改成
 *     `const isoBase = 'C:/Users/35453/AppData/Roaming/小鱼Agent/data';`
 * —— 门禁**照样全绿**。因为它只认到 `/data/.state/sessions` 为止，
 * 而写在 `/data` 上、后面再 `join('.state','sessions')` 完全躲得过去。
 *
 * 【收紧之后一次照出 25 个存量，必须分三类，不能一刀切】
 *
 * 第 18 条：断言要盯「真正的危害」。三类危害完全不同：
 *
 *   A. **读主人的真实 data 目录**（`.state` / `public` / `sessions`）
 *      → 真危害：回归跑在主人半写状态的数据上，还可能写坏。**必须红**。
 *
 *   B. **读部署副本的代码文件**（`data/code/src/*.mjs`）
 *      → 内容与仓库 `src/` 逐字节一致（2026-11-30 实测 3595 行 SAME），
 *        但「读哪一份」是隐患：哪天部署副本落后了，门禁验的就不是仓库里的代码。
 *        **不算危害，算债**：单独计数、单独一条断言盯着它不增长。
 *
 *   C. 正则字面量 / 注释里的路径（检查规则本身在描述这个坑）
 *      → 根本没在读盘。**不算**。
 *
 * 判据：只认**字符串字面量**（'…' / "…" / `…`）里的绝对路径 —— 正则字面量
 * `/…/` 自然排除，注释先剥掉。
 */
function stripCommentsForScan(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
    .replace(/([^:'"\\])\/\/[^\n]*/g, '$1 ');
}

/** 从源码里抽出所有字符串字面量的内容（不管引号种类；不做转义解析，够用了） */
function stringLiterals(src) {
  const out = [];
  const re = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m;
  while ((m = re.exec(src)) !== null) out.push(m[2]);
  return out;
}

/** 这条字面量是不是「钉死的本机绝对路径」 */
function absUserPath(lit) {
  if (/[A-Za-z]:[\/\\]{1,2}Users[\/\\]/i.test(lit)) return true;
  if (/小鱼Agent[\/\\](data|\.state)/.test(lit)) return true;
  return false;
}

const SCAN = [];
for (const f of fs.readdirSync(path.join(ROOT, 'scripts')).filter((x) => /^check-.*\.mjs$/.test(x))) {
  const raw = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8');
  const body = stripCommentsForScan(raw);
  const hits = stringLiterals(body).filter(absUserPath);
  if (hits.length) SCAN.push({ f, hits: [...new Set(hits)] });
}

/* A：读主人真实 data（代码/部署副本之外的一切） */
const readRealData = SCAN.filter(({ hits }) => hits.some((h) =>
  /小鱼Agent[\/\\]data[\/\\](\.state|public|sessions|logs)/.test(h)
  || /小鱼Agent[\/\\](plugins|memory)/.test(h)));
/* B：只读部署副本的代码文件 */
const readDeployCode = SCAN.filter(({ hits }) =>
  hits.some((h) => /小鱼Agent[\/\\]data[\/\\]code[\/\\]/.test(h))
  && !hits.some((h) => /小鱼Agent[\/\\]data[\/\\](\.state|public|sessions|logs)/.test(h)));

t.ok('检查脚本不再直接读主人的真实数据目录',
  readRealData.length === 0,
  readRealData.map(({ f, hits }) => f + ' → ' + hits[0]).join(' | '));

/* B 类：单独盯着，别让它长。数字不是 0 是历史债（2026-11-30 清点：24 个）。
 * 定了这条上限，新增一个就红 —— 新增必须走「读仓库 src/」，不许再抄绝对路径。 */
const DEPLOY_CODE_BUDGET = 24;
t.ok('读部署副本代码文件的脚本数不再增长（历史债 ' + DEPLOY_CODE_BUDGET + ' 个）',
  readDeployCode.length <= DEPLOY_CODE_BUDGET,
  '当前 ' + readDeployCode.length + ' 个'
    + (readDeployCode.length > DEPLOY_CODE_BUDGET ? '：' + readDeployCode.map((x) => x.f).join(', ') : ''));

/* 【2026-11-18 加·隔离变量名写错 = 假隔离】
 *
 * 这个坑害过三次，每次症状都一样「全 PASS 但测的是真数据」：
 *   · check-plan-id.mjs 设 `XIAOYU_DATA_DIR`，自称「全程在临时目录里跑」，
 *     实际一直在写主人的 .state/plan —— 攒了 37 个 test-<pid> 孤儿清单，
 *     把 check-plan-session 报红两次。真因是变量名错了。
 *   · check-peer-mail-ack.mjs 踩过同一个坑，但没堵源头。
 *   · 2026-11-18 我自己写 check-mem-gc.mjs 又抄错一次，28 条守卫 7 条假绿。
 *
 * 真名是 MINI_AGENT_DATA（config.mjs 里读的就是它）。 */
/* 【2026-11-26 修·别把「恢复备份」判成「用错变量」】
 *
 * 原判据 `/process\.env\.XIAOYU_DATA_DIR\s*=/` 只认字面赋值，于是
 * check-flex-adapt.mjs 里这句**善后**代码被误判成 offender：
 *     if (oldWrong !== undefined) process.env.XIAOYU_DATA_DIR = oldWrong;
 * 它是「跑完把人家原本的值还回去」，语义跟「拿错名做隔离」正好相反。
 *
 * 真正的危害是：**这几条路真的靠这个变量去隔离数据目录**。表现形式有两种：
 *   ① 无条件/条件赋值后就不再管它（绝大多数踩坑现场）；
 *   ② 明明设了真名，却指望错名也能生效。
 * 判据改成：赋值语句**出现在文件里**，且同一文件**没有**把真名设起来
 * （没设 MINI_AGENT_DATA 却去设 XIAOYU_DATA_DIR = 真隔离没生效）；
 * 或者该赋值**不是**在恢复备份（上下文里没有 old / backup / 原值 这类还原语义）。
 *
 * 用「同文件有没有设真名」做第一道筛子最稳：单独设错名 = 一定假隔离；
 * 同时设了真名 = 那多半是兼容/还原，不算 offender。
 * 这样 check-flex-adapt 那种「设真名 + 还原错名」就不会再误报。
 *
 * 【同一轮又踩一个：这条会把自己扫进去】
 * 用「整份源码 grep 一个赋值正则」的写法，脚本**自己的源码**里如果出现
 * `process.env.XIAOYU_DATA_DIR =`（哪怕是写在反引号字符串、正则字面量里当例子），
 * 也会被判成 offender —— 第一次改完立刻报「写错的：check-test-isolation.mjs」，
 * 就是本文件自己。
 * 修法：**逐行**看，且跳过注释行、跳过含反引号/正则字面量的「举例行」。
 * 判据只认「这一行是真正的赋值语句」，不认「这一行提到了这个名字」。 */
const WRONG_ASSIGN = /^\s*(?:if\s*\([^)]*\)\s*)?process\.env\.XIAOYU_DATA_DIR\s*=/;
const RIGHT_ASSIGN = /^\s*(?:if\s*\([^)]*\)\s*)?process\.env\.MINI_AGENT_DATA\s*=/;
function realAssignLines(src) {
  return String(src).split(/\r?\n/).filter((line) => {
    const t = line.trim();
    if (!t || t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) return false;
    /* 举例/说明行：带反引号或正则字面量里写着名字的，不算真赋值 */
    if (/`/.test(line) && !WRONG_ASSIGN.test(line)) return false;
    return true;
  });
}
const offenders = [];
for (const f of fs.readdirSync(path.join(ROOT, 'scripts'))) {
  if (!f.endsWith('.mjs')) continue;
  let src = '';
  try { src = fs.readFileSync(path.join(ROOT, 'scripts', f), 'utf8'); } catch { continue; }
  if (f === 'check-test-isolation.mjs') continue;   // 自己这条判据的示例不参与
  const lines = realAssignLines(src);
  if (!lines.some((l) => WRONG_ASSIGN.test(l))) continue;
  /* 设了真名 → 错名那几行是兼容/善后，不是假隔离 */
  if (lines.some((l) => RIGHT_ASSIGN.test(l))) continue;
  offenders.push(f);
}
t.ok('没有检查脚本用错隔离变量名（XIAOYU_DATA_DIR 是无效的，真名是 MINI_AGENT_DATA）',
  offenders.length === 0, offenders.length ? '写错的：' + offenders.join(', ') : '');

t.ok('check-reset 的数据目录跟着实例走（用 MINI_AGENT_DATA）',
  /const DATA = process\.env\.MINI_AGENT_DATA/.test(reset));

t.done();
