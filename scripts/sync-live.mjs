#!/usr/bin/env node
/**
 * 把小改动同步到「打包后真正会生效」的那两层。
 *
 * 为什么需要这个脚本
 * ------------------
 * 打包之后，程序不是只认 asar。它有三层，越前面的越优先：
 *
 *   1. <数据目录>/code/        —— js / mjs 都从这里加载（main.cjs 的 importSrc）
 *   2. <数据目录>/public/      —— 网页从这里读（server.mjs 的 PUBLIC_OVERRIDE）
 *   3. app.asar 里的那份        —— 兜底，上面没有才用它
 *
 * 踩过的坑：改了源码、重打了 asar，一启动发现改动没生效 ——
 * 因为 code/ 里那份旧的先被加载了。反过来也有：更新流程往 code/ 写了新文件，
 * 但你只改了 asar，两边就此分家，谁也说不清在跑哪份。
 *
 * 这个脚本干一件事：把源码目录里「该同步的」推到 1 和 2，
 * 让三层永远一致。
 *
 * 比较用「归一化后的内容」而不是文件字节 ——
 * 不然 git / 更新流程写进去的 CRLF，跟本地 LF 一撞，每个文件都报「不同」，
 * 天天满屏差异，真有问题反而看不见了。
 *
 * 用法
 * ----
 *   node scripts/sync-live.mjs            # 同步
 *   node scripts/sync-live.mjs --dry      # 只看看会动哪些文件，不写
 *   node scripts/sync-live.mjs --check    # 只检查三层一致不一致，不写
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const CHECK = args.includes('--check');
// 同步之前先过一遍预检：会把白屏的错误挡在「进到安装版」之前。
// 真需要硬推的时候加 --no-gate（比如只想补一个无关紧要的文件）。
const SKIP_GATE = args.includes('--no-gate');
/** 数据目录校验的逃生口：确认那个目录就是目标时用 */
const FORCE_DIR = args.includes('--force-dir');

if (!CHECK && !DRY && !SKIP_GATE) {
  /**
   * 为什么把闸设在这里
   * ------------------
   * sync-live 是「源码 → 安装版」的唯一通路，也是这次事故的扩散通道：
   * 小鱼的改动直接落在数据目录、没进源码，于是源码是干净的、git 是干净的，
   * 一读 `node --check` 全过，谁都不知道安装版里那个页面已经打不开了。
   *
   * 在唯一的出口上装一道闸，比事后靠人记得跑检查可靠。
   */
  const { execFileSync } = await import('node:child_process');
  try {
    execFileSync(process.execPath, [join(HERE, 'check-ui.mjs')], { stdio: 'inherit' });
  } catch {
    console.error('');
    console.error('页面自检没过，同步已中止。');
    console.error('（确认只是无关改动、要强行同步的话，加 --no-gate）');
    process.exit(1);
  }
}

/** 数据目录：跟 src/config.mjs 一个规矩 */
function dataDir() {
  if (process.env.MINI_AGENT_DATA) return process.env.MINI_AGENT_DATA;
  const appData = process.env.APPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Roaming');
  return join(appData, '小鱼Agent', 'data');
}

const DATA = dataDir();
const CODE = join(DATA, 'code');
const PUBLIC = join(DATA, 'public');

function DEFAULT_DATA_HINT() {
  const appData = process.env.APPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Roaming');
  return join(appData, '小鱼Agent', 'data');
}

/**
 * 数据目录是不是真的「小鱼Agent 的数据目录」。
 *
 * 为什么加这道：2026-10-30 我在同一个 shell 里跑过测试探针，那探针设了
 *   MINI_AGENT_DATA=<临时目录>\obprobe1
 * 环境变量留在了 shell 里。之后跑 sync-live，它老老实实照着环境变量算，
 * 把 102 个文件往那个临时目录里同步 —— 真正的安装版一个字节没动，
 * 而屏幕上刷满「差异 102 个」，看起来像正常同步。
 *
 * 试过但不够的两条判据（探针目录是从真目录拷出来的，全都过）：
 *   ✘ 「有 .state 或 code 或 public」 —— 三样都有
 *   ✘ 「.state 下有 ≥2 个真标记」 —— features.json / memory / personas 全有
 *
 * 最终判据：**默认位置存在时，只认默认位置。**
 * 想同步到别处，必须显式加 --force-dir，让人有意识地做这个决定。
 */
function looksLikeDataDir(d) {
  const appData = process.env.APPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Roaming');
  const DEFAULT = join(appData, '小鱼Agent', 'data');
  const norm = (p) => String(p).replace(/[\\/]+/g, '\\').replace(/\\$/, '').toLowerCase();
  const isDefault = norm(d) === norm(DEFAULT);
  const hasDefault = existsSync(DEFAULT);

  // 已经有真安装版放在默认位置了 —— 那就不许同步到别的目录去
  if (hasDefault && !isDefault) return false;

  // 就是默认位置（或者这台机器还没装过）：再确认它结构上像个数据目录
  const hasState = (() => {
    try { return statSync(join(d, '.state')).isDirectory(); } catch { return false; }
  })();
  const hasCode = (() => {
    try { return statSync(join(d, 'code', 'src')).isDirectory(); } catch { return false; }
  })();
  return hasState || hasCode;
}

if (!CHECK && !DRY && !FORCE_DIR && !looksLikeDataDir(DATA)) {
  console.error('');
  console.error('✘ 数据目录不是小鱼Agent 的安装位置：' + DATA);
  console.error('  已经有安装版装在 ' + DEFAULT_DATA_HINT() + '，不该同步到别处。');
  if (process.env.MINI_AGENT_DATA) {
    console.error('  这次是从环境变量 MINI_AGENT_DATA 拿到的。');
    console.error('  多半是之前跑测试探针留下的（比如 %TEMP%\\obprobe1）。');
    console.error('  清掉再跑：PowerShell → Remove-Item Env:\\MINI_AGENT_DATA');
  }
  console.error('  确认这个目录是对的、就是要往这儿同步，加 --force-dir。');
  process.exit(1);
}

/** 这些后缀是二进制，按原始字节比；其余按「行尾归一化后的文本」比 */
const BINARY_EXT = new Set(['.ico', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.mp3', '.m4a', '.wav', '.zip', '.woff', '.woff2', '.ttf', '.otf', '.exe', '.dll', '.node']);

/** 永远不同步的目录名 / 文件名特征 */
function skipFile(name, full) {
  if (name === 'node_modules' || name === 'sandbox' || name === 'dump' || name === 'dist') return true;
  if (name === '__pycache__') return true;
  if (name.endsWith('.bak') || name.includes('.bak-')) return true;
  if (extname(name) === '.pyc') return true;
  if (name === '.env' || name === '.env.local') return true; // 密钥不进代码目录
  return false;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (skipFile(name, join(dir, name))) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 内容指纹：文本按行尾归一化后算，二进制按原始字节算 */
function finger(file) {
  try {
    const buf = readFileSync(file);
    if (BINARY_EXT.has(extname(file).toLowerCase())) {
      return createHash('md5').update(buf).digest('hex');
    }
    const text = buf.toString('utf8').replace(/\r\n/g, '\n');
    return createHash('md5').update(text, 'utf8').digest('hex');
  } catch {
    return '';
  }
}

// 收集要同步的
const targets = [];
// vendor/ 放的是运行期要 exec 的外部程序（video-watch 的 vw.py + 替身 magick.bat），
// 跟 src 一样属于「没有就跑不起来」的那一类，必须一起同步。
// skills/ 是随包技能（skills.mjs 的 skillDirs 第二份），运行时扫 code/skills——
// 不进同步表的话，随包新技能永远到不了老用户手里（同 11-22 那次的坑同一形状）。
for (const sub of ['src', 'public', 'electron', 'persona', 'assets', 'skills', 'scripts', 'vendor']) {
  const abs = join(ROOT, sub);
  if (!existsSync(abs)) continue;
  for (const f of walk(abs)) {
    /**
     * 【2026-11-11 修·主人报「点关闭显示屏没反应」】
     *
     * 原来 `scripts/` 只同步 `scripts/voice/**` 一件东西：
     *   if (sub === 'scripts' && !f.includes(join('scripts','voice'))) continue;
     * 于是 `scripts/screen-off.ps1`（关闭显示屏真正干活的那个 PowerShell）
     * **从来没被同步到生效目录** —— 接口里 existsSync 判不到文件，
     * 一路返回「找不到 scripts/screen-off.ps1」，主人点按钮就像点了块木头。
     *
     * 那次改成放行两类：`scripts/voice/**` 和 `scripts/` 顶层的 .ps1。
     *
     * 【2026-11-26 修·同一个坑第二次踩，改判据】
     *
     * 这次轮到 `scripts/maint.mjs` —— 它在顶层，却是 .mjs 不是 .ps1，
     * 于是又被那道「只认顶层 .ps1」的闸挡住，**代码同步不到 code/**。
     * 后果特别阴：调度器 findScript() 找不到脚本 → 返回「打包漏了？」→
     * 只在日志里打一行，然后**永远不清理**。跟 11-08 那个 if(false) 一样静默。
     *
     * 根因是判据按「路径形状」（是不是 .ps1 / 是不是在 voice/ 下）猜，
     * 而程序到底需要哪个脚本是**已知的**。所以改成显式白名单
     * RUNTIME_SCRIPTS —— 加新的运行时脚本请往那张表里加一行，别再靠扩展名推断。
     * （判据要盯真正的需求，不是盯文件的形状 —— MEMORY.md 第 18 条同一个道理。）
     */
    if (sub === 'scripts') {
      const relF = relative(ROOT, f).replace(/\\/g, '/');
      const isVoice = relF.startsWith('scripts/voice/');
      /* 运行时真的会去调用的脚本 —— 只放 src/*.mjs 里真的会
       * exec / join(scriptsDir()) 到的那些。
       * check-*.mjs 是门禁，不进这里（同步到生效目录只会变脏）。 */
      const RUNTIME_SCRIPTS = new Set([
        'scripts/maint.mjs',        // 维护子进程入口（src/maint-schedule.mjs 拉起）
        'scripts/mem-gc.mjs',       // 孤儿回收（手动 / 调度）
        /* 【2026-12-04 加】从 `_packed` / `_gc` 里捞回文件的工具。
         * 它是**主人手上的救命工具**，不是门禁 —— 门禁同步到生效目录只会变脏，
         * 可这个必须到那儿，否则出事那天主人在生效目录里找不到它。
         * 判据：`check-restore-pack` 只验仓库那份，这一行靠 `check-runtime-scripts` 的
         * 「白名单里的脚本都在 code/ 里」那条守着。 */
        'scripts/restore-pack.mjs',
        'scripts/screen-off.ps1',   // 关屏（tools-screen.mjs:58 的 join(scriptsDir(),...))
        'scripts/qq-protocol.mjs',
        'scripts/fetch-txt.mjs',
        'scripts/fetch-batch.mjs',
        'scripts/make-docx.mjs',
        'scripts/make-pptx.mjs',
        'scripts/make-xlsx.mjs',
      ]);
      const isRuntime = RUNTIME_SCRIPTS.has(relF);
      const isTopPs1 = /^scripts\/[^/]+\.ps1$/i.test(relF);
      if (!isVoice && !isTopPs1 && !isRuntime) continue;
    }
    targets.push(relative(ROOT, f).replace(/\\/g, '/'));
  }
}
if (existsSync(join(ROOT, 'package.json'))) targets.push('package.json');

const report = { same: 0, written: 0, diff: 0, writtenList: [] };

/**
 * 把一个文件从源目录同步到目标目录。
 *
 * @param {string} destRoot 目标根
 * @param {string} rel      相对源根的路径（如 'public/index.html'）
 * @param {{stripPrefix?: string}} [opts]
 *        stripPrefix：拼目标路径前，先把这个前缀从 rel 头上削掉。
 *        源路径永远用完整的 rel —— 削的只能是目标那边。
 */
function syncTo(destRoot, rel, opts = {}) {
  const srcFile = join(ROOT, rel);
  const destRel = opts.stripPrefix && rel.startsWith(opts.stripPrefix)
    ? rel.slice(opts.stripPrefix.length)
    : rel;
  const dest = join(destRoot, destRel);
  const a = finger(srcFile);
  const b = existsSync(dest) ? finger(dest) : '';
  if (a === b) {
    report.same++;
    return;
  }
  report.diff++;
  if (CHECK) {
    console.log(`  差异: ${destRel}${b ? '' : '（目标没有）'}`);
    return;
  }
  if (DRY) {
    console.log(`  会写: ${destRel}`);
    return;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(srcFile));
  report.written++;
  /* 记下写了哪些（相对源根）。末尾要据此判断「这次动没动后端代码，需不需要重启」。 */
  report.writtenList.push(rel);
}

console.log('源码目录: ' + ROOT);
console.log('数据目录: ' + DATA);
console.log('');

console.log('[1/2] 同步到 code/ …');
for (const rel of targets) {
  /**
   * 【electron/ 为什么不进 code/ —— 2026-11-02 血的教训】
   *
   * 主进程 `main.cjs` 也被热更覆盖过一份带重复声明的旧稿，结果双击就弹
   * 「SyntaxError: Identifier 'TITLEBAR_SHALLOW_BLUE' has already been declared」——
   * 界面连一帧都出不来，改源码、重打安装包全白费（因为启动时读的是 code/ 那份）。
   *
   * 主进程是「壳」，换个版本本来就该跟着安装包走；让它能被热更改写，
   * 等于把「起不来」这件事装进了更新里。所以这里把 electron/ 明确排除。
   */
  /**
   * 【2026-12-30 #814 修·漏同步构建产物 log.bundle.js】
   *
   * 原正则故意把 public/ 排除在 code/ 外，理由是「主进程壳不能被热更改写」——
   * 那是针对 electron/ 的。public/ui/log.bundle.js 是 esbuild 构建产物（前端
   * bundle），不在这条理由射程里；但它被 Electron 打包进 asar 时落在
   * `public/ui/`，安装后又被 updater/code 层拷进 `data/code/public/ui/`。
   * 过去 sync-live 只把 public/ 写到 `data/public/`（[2/2] 段），code/ 里那份
   * 一直停在11-24旧包（382907B、无 TextStep）——正式实例的 readPublic
   * （server.mjs:650）只读 `data/public/`，所以平时看不出事；可一旦版本判定
   * 等路径读到 code/ 那份，就会拿到旧界面。更要紧的是门禁只验源码、假绿。
   *
   * 修法：只开一个口子 —— `public/ui/log.bundle.js`（唯一需要 code/ 副本
   * 的构建产物）双写 code/；其余 public/** 仍只进 data/public/，index.html、
   * chat.js 等 #799/#804 已落段不回灌 code（后端子路缺口在 #813 另行处理）。
   * 否决「改 codeDirUsable 判定回落 asar」：判定在 electron/main.cjs（#813
   * 射程、版本口径动不得），且 asar 里那份同样可能是旧的，回落并不能保证新。
   * 同步双写是唯一能保证「运行层 = 源码」逐字节一致的落点。
   */
  if (!/^(src|persona|skills|assets|scripts|vendor|package\.json)/.test(rel)
    && rel !== 'public/ui/log.bundle.js') continue;
  syncTo(CODE, rel);
}

console.log('[2/2] 同步到 public/ …');
for (const rel of targets) {
  if (!rel.startsWith('public/')) continue;
  /**
   * 注意：这里要传一个对象，不能直接传字符串。
   *
   * 为什么：PUBLIC 已经是 <数据目录>/public，而 rel 是 'public/index.html'，
   * 两边直接拼会变成 <数据目录>/public/public/index.html ——
   * 程序读的却是 <数据目录>/public/index.html（见 server.mjs 的 readPublic）。
   * 多这一层，界面改动就全落到没人看的地方了（踩过，血亏）。
   *
   * 但源文件那边必须保留完整的 'public/index.html' ——
   * 削前缀只能削「目标」，源路径要原样。
   * （刚才两边一起削ï¼源文件变成了根目录的 index.html，直接 ENOENT。ï¼
   */
  syncTo(PUBLIC, rel, { stripPrefix: 'public/' });
}

console.log('');
if (CHECK) {
  console.log(`检查完毕：${report.same} 个一致，${report.diff} 个有差异`);
  if (report.diff) {
    console.log('');
    console.log('跑一遍 `node scripts/sync-live.mjs` 就能补齐。');
    process.exitCode = 1;
  }
} else if (DRY) {
  console.log(`预览：${report.same} 个不用动，${report.diff} 个会写`);
} else {
  console.log(`同步完成：${report.written} 个写入，${report.same} 个本来就一致`);
}

console.log('');
console.log('提醒：同步只是让「已经装好的程序」立刻用上新代码；');
console.log('      要发版还是要重新打 asar（npm run pack:exe）。');

/**
 * 【2026-11-10 加·后端改动必须重启才生效，别让人白等】
 *
 * 踩过的坑：改完 src/server.mjs（模型列表拉取兜底），sync-live 同步过去了，
 * 文件确实是新的，但**正在跑的进程还持有旧模块**（Node 的 ESM 加载一次就缓存，
 * 不重启不会重新读盘）。结果界面上点「拉一下」还是 401，
 * 查了半天代码都对 —— 因为跑的根本不是那份代码。
 *
 * 所以：同步里只要动了 src/ 或 electron/ 下的 .mjs/.cjs，就必须明确喊一声
 * 「要重启才生效」，别让主人以为改失败了。
 */
const needRestart = (report.writtenList || []).some((f) => /^(src|electron)[\\/].*\.(mjs|cjs)$/i.test(String(f)));
if (needRestart) {
  console.log('');
  console.log('⚠️ 这次改了后端代码（src/ 或 electron/ 下的 .mjs/.cjs）：');
  console.log('   文件已经是新的了，但**正在跑的那个进程还在用内存里的旧代码**。');
  console.log('   要让改动生效，得重启一次小鱼Agent（关掉窗口不算，要从托盘退出或重开程序）。');
}
