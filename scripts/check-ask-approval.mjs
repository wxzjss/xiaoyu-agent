#!/usr/bin/env node
/**
 * askApproval 真弹窗 · 端到端回归（2026-11-11）
 *
 * 【为什么要有这个】
 * 2026-11-10 三方审计抓到：`askApproval`（危险动作弹窗问主人）**从来没被注入**
 * —— ui-guard 里调 `exec.askApproval`，全仓没有任何一方提供这个函数。
 * 于是所有 needAsk=true 的操作都走「主人没有点头」分支，还报绿 ✓。
 * 注入修好之后，这条链路必须真机验一遍，不能只靠单元断言：
 *
 *   危险动作 → SSE ask_approval → 前端弹确认框 → 主人点允许/不许
 *   → POST /api/ask-approval → 工具继续执行 / 返回红 ✗
 *
 * 【怎么做到不碰主人的桌面 + 走真实用户路径】
 * 起隔离实例（_test-instance.mjs），自己 spawn 一个空白记事本当靶子。
 * **消息从浏览器页面里发**（往 #input 塞字 + 回车）—— 前端自己持有 SSE 流，
 * ask_approval 才会真的走到弹窗；脚本从旁边只做两件事：CDP 点确认框、
 * 用 /api/chat/live 断言工具结果。ui_observe 只看靶子记事本（hwnd 是测试查的），
 * ui_key 按的是 ctrl+delete —— 命中 DANGER_KEYS_EN（needAsk），
 * 点「不许」什么都没发生；点「允许」也只往空记事本按一下，无害。
 *
 * 跑法：node scripts/check-ask-approval.mjs   （要网络 + 模型配置，比较慢）
 */
import { spawn, execFile, execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';
import { connect as cdpConnect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, detail = '') => {
  if (c) { pass++; console.log('  [ok] ' + m + (detail ? '   ' + detail : '')); }
  else { fail++; console.log('  [FAIL] ' + m + (detail ? '   ' + detail : '')); }
};

/* ---- 靶子窗口 ----
 *
 * 2026-11-16 换掉记事本：这台机器的记事本是**商店版（UWP）**，
 * notepad.exe 只是个转接壳 —— 实测壳自己 MainWindowHandle=0，真窗口挂在
 * broker 拉起的**另一个进程**上，父进程根本不是我们 spawn 的那个。
 * 所以「只认自己 spawn 的那棵树」永远等不到窗口，只能掉进「正常窗口」兜底，
 * 那个窗口就直接糊到主人脸上 —— 主人今天报的「记事本的问题又冒出来了」就是它。
 *
 * 换成自己起的 WinForms 窗口，三个好处：
 *   ① 进程是我们亲生的：pid 确定、taskkill /T 一定清得掉；
 *   ② 一出生就 SetWindowPos 甩到 (-32000,-32000)，主人看不见，但句柄照旧是真的；
 *   ③ 里面是多行 TextBox：UIA 读得到文字、ctrl+delete 按得进去 —— 测试要的就这两点。
 */
import { tmpdir } from 'node:os';

const TARGET_MARK = 'xiaoyu-target';

/**
 * 靶子进程的「指纹」：靶子脚本 base64 的前 28 个字符。
 *
 * 为什么要这个：扫尸（sweepStaleLedger）要在**拉起之前**就能认出上次留下的靶子，
 * 可命令行里只有一串 base64。base64 是从第一个字节开始编的，脚本开头那段
 * （Add-Type …）永远一样 → 前 28 个字符恒定，拿它当指纹正好。
 * 为什么不额外塞个字面量参数：`-EncodedCommand` 后面跟多余参数时，
 * powershell 会当成参数错误直接退出（实测「使用 -Command 或 -EncodedCommand
 * 指定了命令」那句报错），靶子反而起不来。
 */
const MARK_B64 = Buffer.from(targetScript(''), 'utf16le').toString('base64').slice(0, 28);

function targetScript(hsPath) {
  /* 注意：这段 PowerShell 里**不许出现 try/finally**（PowerShell 5.1 走
   * -EncodedCommand 时会被防病毒扫成 ScriptContainedMaliciousContent）。 */
  return [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    "$f = New-Object System.Windows.Forms.Form",
    "$f.Text = '" + TARGET_MARK + "'",
    '$f.Width = 520',
    '$f.Height = 360',
    '$t = New-Object System.Windows.Forms.TextBox',
    '$t.Multiline = $true',
    "$t.Dock = 'Fill'",
    "$t.Text = 'xiaoyu target window'",
    '[void]$f.Controls.Add($t)',
    '$f.Show()',
    "Add-Type -Namespace XyT -Name W -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);'",
    '[void][XyT.W]::SetWindowPos($f.Handle, [IntPtr]::Zero, -32000, -32000, 0, 0, 0x1 -bor 0x4 -bor 0x10)',
    "[System.IO.File]::WriteAllText('" + hsPath.replace(/\\/g, '\\\\') + "', [string]$f.Handle)",
    'while ($true) { [System.Windows.Forms.Application]::DoEvents(); Start-Sleep -Milliseconds 150 }',
  ].join('; ');
}

/**
 * 起一个靶子窗口，返回 { pid, hwnd }。拿不到就返回 null（调用处会判失败）。
 * 句柄通过一个握手文件回传 —— 比事后去查 MainWindowHandle 稳，不受启动时序影响。
 */
async function spawnTargetWindow() {
  const hs = join(tmpdir(), 'xy-ask-target-' + process.pid + '.txt');
  try { unlinkSync(hs); } catch {}
  const b64 = Buffer.from(targetScript(hs), 'utf16le').toString('base64');
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64], {
    stdio: 'ignore', windowsHide: true, detached: false,
  });
  if (!p || !p.pid) return null;
  _myTargetPids.add(Number(p.pid));
  writeLedger();
  for (let i = 0; i < 60; i++) {
    if (existsSync(hs)) {
      let hwnd = 0;
      try { hwnd = Number(String(readFileSync(hs, 'utf8')).trim()); } catch {}
      if (hwnd > 0) { try { unlinkSync(hs); } catch {} return { pid: Number(p.pid), hwnd }; }
    }
    await sleep(250);
  }
  try { killTarget(p.pid); } catch {}
  return null;
}

/**
 * 【2026-11-15 修·跑回归会漏一堆记事本窗口（主人报「后台近十个记事本」）】
 *
 * 现场：主人后台堆了 9 个记事本，时间戳正好对应 13:39~14:17 我跑分片回归的时段。
 *
 * 病根两个，叠在一起：
 *   ① 只 kill 了 spawn 出来的那个 pid。Win11 记事本是 UWP 转接：
 *      真窗口挂在**子进程**上，父进程（spawn 的那个）和转接壳都留着，
 *      窗口就残在那儿 —— 每跑一次漏一个，跑十次漏十个。
 *   ② 脚本中途崩了/被超时掐了（今天被打断过好几次），finally 根本走不到，
 *      一个都不杀。
 *
 * 修法：spawn 时把整棵进程树的 pid 记在模块级集合里，收尾全杀；
 * 再挂退出/中断钩子兜底 —— 崩了也清。只动自己这次开的，不碰主人自己开的。
 */
const _myTargetPids = new Set();

/**
 * 【2026-11-15 补·被强杀时也能清干净 —— 用「pid 落盘 + 下次启动先扫尸」】
 *
 * 上面那套（整树 taskkill + exit/SIGINT/SIGTERM 钩子）只能挡住「正常崩」。
 * 挡不住**被 Stop-Process -Force / 超时 taskkill 直接砍**——那种情况下
 * node 的 exit 钩子根本不会执行，记事本就永久留下来了。
 * 主人今天就是被这个烦到：「记事本还是会偶尔时不时打开」。
 *
 * 所以再加一条落盘账：spawn 后立刻把 pid 写进 scripts/.notepad-pids.json；
 * **每次脚本启动第一件事**就是读这个文件，把上次没清掉的 pid 全杀掉。
 * 强杀留下的孤儿，下一次跑就自动收走了。
 */
/**
 * 【2026-11-18 改·不要写死本机绝对路径】
 *
 * 原来这里是 `'D:\\小鱼Agent\\scripts\\.notepad-pids.json'` —— 写死的。
 * 两个问题：
 *   ① 这个仓库搬过一次家（C:\Users\...\WorkBuddy\  →  D:\），
 *      再搬一次、或者别人 clone 到别处，这块就直接失效（而且失效是**静默**的：
 *      扫尸扫不到，记事本孤儿又回来了，但没有任何报错）；
 *   ② 它是 `scripts/` 下的文件，`scripts/` 是**会进发布包**的目录 ——
 *      本机用户名/盘符不该出现在发布物里。
 * 现在按「脚本自己所在的目录」算，跟仓库放哪儿无关。
 */
const SCRIPTS_DIR = import.meta.dirname || join(process.cwd(), 'scripts');
const PID_LEDGER = join(SCRIPTS_DIR, '.notepad-pids.json');
/** 调试日志（跑一次写一次，收尾自动删） */
const DIALOG_LOG = join(SCRIPTS_DIR, '_dlglog.txt');

function sweepStaleLedger() {
  try {
    if (!existsSync(PID_LEDGER)) return 0;
    const raw = readFileSync(PID_LEDGER, 'utf8');
    const list = JSON.parse(raw);
    let n = 0;
    for (const id of Array.isArray(list) ? list : []) {
      const pid = Number(id);
      if (!pid) continue;
      try {
        const name = execFileSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
        /* 认两种：
         *  · 老账里的记事本（2026-11-15 那批遗留，顺手收掉）
         *  · 现在起的 powershell 靶子 —— powershell 太常见，必须再核一遍
         *    命令行里有没有靶子标记，防 pid 复用误杀主人自己的脚本。 */
        let hit = /notepad/i.test(name);
        if (!hit && /powershell/i.test(name)) {
          try {
            const cmd = execFileSync('powershell.exe', ['-NoProfile', '-Command',
              '(Get-CimInstance Win32_Process -Filter "ProcessId=' + pid + '").CommandLine'],
            { encoding: 'utf8', windowsHide: true, timeout: 8000 });
            hit = String(cmd).includes(MARK_B64);
          } catch { hit = false; }
        }
        if (!hit) continue;
        spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        n++;
      } catch {}
    }
    try { unlinkSync(PID_LEDGER); } catch {}
    if (n) console.log('[check-ask-approval] 顺手清掉上次遗留的靶子 ' + n + ' 个');
    return n;
  } catch { return 0; }
}

function writeLedger() {
  try { writeFileSync(PID_LEDGER, JSON.stringify([..._myTargetPids]), 'utf8'); } catch {}
}

/* 一进门先扫尸 */
sweepStaleLedger();

/**
 * 把某个窗口挪到屏幕外（不激活、不改大小、不抢焦点）。
 * 失败一律吞掉：挪不动只是难看，不能因此让测试跑不了。
 */
function parkWindow(hwnd) {
  const h = Number(hwnd) || 0;
  if (!h) return;
  try {
    const ps = 'Add-Type -Namespace XyPark -Name U -MemberDefinition '
      + "'[DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);';"
      + ' [void][XyPark.U]::SetWindowPos([IntPtr]' + h + ', [IntPtr]::Zero, -32000, -32000, 0, 0, 0x1 -bor 0x4 -bor 0x10)';
    execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 8000, encoding: 'utf8' });
  } catch { /* 挪不动就算了 */ }
}

function killTarget(pid) {
  const ids = new Set(_myTargetPids);
  if (pid) ids.add(Number(pid));
  /* /T 连子进程树一起杀 —— UWP 记事本只杀父进程是关不掉窗口的 */
  for (const id of ids) {
    try { spawn('taskkill', ['/PID', String(id), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
  }
  _myTargetPids.clear();
}

/* 【崩了也要清】不装这些钩子，脚本被掐/抛错就是永久漏一个窗口 */
function sweepMyTargets() {
  try { if (_myTargetPids.size) killTarget(null); } catch {}
}
try { process.on('exit', sweepMyTargets); } catch {}
try { process.on('SIGINT', () => { sweepMyTargets(); process.exit(130); }); } catch {}
try { process.on('SIGTERM', () => { sweepMyTargets(); process.exit(143); }); } catch {}

/* ---- CDP 助手 ---- */

async function cdpTry(cdp, expr) {
  try { return await cdp.eval(expr); } catch { return undefined; }
}

/* ⚠ cdp.eval 会把表达式包进 (async () => { ... })()，**不自动 return** ——
 * 里头必须自己写 return，不然永远拿到 undefined（第一版就栽在这）。 */

/* 把还开着的旧确认框按「不许」收掉 —— 不然新一轮的弹窗出不来 / 会点错框 */
async function cdpDismissStale(cdp) {
  for (let i = 0; i < 12; i++) {
    const v = await cdpTry(cdp, `return (function(){
      const d = document.getElementById('confirmDlg');
      if (!d || !d.open) return 'closed';
      const c = document.getElementById('confirmCancel');
      if (c) c.click();
      return 'dismissed';
    })()`);
    if (v === 'closed') return;
    await sleep(400);
  }
}

/* 2026-11-14 诊断用 */
function fsAppend(file, line) {
  try { writeFileSync(file, readFileSync(file, 'utf8') + line + '\r\n'); }
  catch (e) { try { writeFileSync(file, line + '\r\n'); } catch (e2) {} }
}

/* 等确认框弹出来；wantClickOk=true 点「允许」，false 点「不许」。
 * 返回 'clicked:标题' / 'timeout'。弹窗最长等 90 秒（前端拿到事件有延迟）。 */
async function cdpWaitDialogAndClick(cdp, wantClickOk) {
  let dumped = 0;
  for (let i = 0; i < 225; i++) {
    /* 2026-11-14 诊断：每 10 轮（4 秒）dump 一次页面状态 */
    if (i % 10 === 0) {
      try {
        /**
         * 【2026-11-28 修·这两个字段一直在骗人】
         *
         * 原来写的是 `turns: (window.turns||[]).length` 和
         * `busy: String(window._curInFlight)` —— 可页面上**根本没有这两个变量**
         * （`grep -c` 都是 0）。于是 dump 永远打印 `turns:0` / `busy:"undefined"`，
         * 看着像「这一轮压根没开」，实际上只是探针在读不存在的名字。
         * 我上一轮就是被这两行带偏，跑到定价逻辑里去翻了一整天。
         *
         * 现在换成页面上真实存在的量：
         *   · 发送按钮是不是禁用（busy 的直接体现）
         *   · 消息气泡数（有没有新气泡长出来）
         *   · 最后一条消息的尾巴（贴出弹窗标题/错误原文）
         */
        const st = await cdpTry(cdp, `return JSON.stringify({
          dlgOpen: !!(document.getElementById('confirmDlg') || {}).open,
          dlgExists: !!document.getElementById('confirmDlg'),
          title: ((document.getElementById('confirmTitle')||{}).textContent||'').slice(0,80),
          msgs: document.querySelectorAll('.msg').length,
          lastMsg: ((document.querySelector('.msg:last-child')||{}).textContent||'').slice(0,160),
          hidden: document.hidden,
          sid: String((window.__logState && window.__logState.sid) || ''),
          sendDisabled: !!(document.getElementById('send') || {}).disabled,
          inFlightRemembered: !!(window.__xyLiveStartAt),
        })`);
        fsAppend(DIALOG_LOG, 'i=' + i + ' ' + st);
      } catch (e) {}
    }
    const v = await cdpTry(cdp, `return (function(){
      const d = document.getElementById('confirmDlg');
      if (!d || !d.open) return 'closed';
      const t = (document.getElementById('confirmTitle')||{}).textContent || '';
      if (!/她要动/.test(t)) return 'closed';
      const b = document.getElementById(${wantClickOk ? "'confirmOk'" : "'confirmCancel'"});
      if (!b) return 'nobtn';
      b.click();
      return 'clicked:' + t;
    })()`);
    if (typeof v === 'string' && v.startsWith('clicked:')) return v;
    await sleep(400);
  }
  return 'timeout';
}

/* 从浏览器页面把话发出去（真实用户路径：#input + 回车） */
async function pageSend(cdp, text) {
  const v = await cdpTry(cdp, `return (function(){
    const inp = document.getElementById('input');
    if (!inp) return 'no-input';
    inp.value = ${JSON.stringify(text)};
    inp.focus();
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    return 'sent';
  })()`);
  return v;
}

/* 这一轮的 sessionId：发完立刻问 /api/running */
async function grabSessionId(base) {
  for (let i = 0; i < 40; i++) {
    try {
      const j = await fetch(base + '/api/running').then((r) => r.json());
      const list = (j && j.running) || [];
      if (list.length) return list[0].sessionId;
    } catch {}
    await sleep(500);
  }
  return null;
}

/* 等 live 事件流里出现 ui_key 的 tool_end（/api/chat/live 的 events 是原始事件，type/name/ok/output） */
async function waitUiKeyDone(base, sid, maxMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const lv = await fetch(base + '/api/chat/live?sessionId=' + encodeURIComponent(sid)).then((r) => r.json());
      const evs = (lv && (lv.events || lv.items)) || [];
      const ends = evs.filter((e) => e && e.type === 'tool_end' && e.name === 'ui_key');
      if (ends.length) return ends;
    } catch {}
    await sleep(1000);
  }
  return [];
}

/* 等这一轮彻底收尾（running 里没了）—— 下一轮要等空闲才能发 */
async function waitTurnEnd(base, sid, maxMs = 150000) {
  const t0 = Date.now();
  while (Date.now() - t0 < maxMs) {
    try {
      const j = await fetch(base + '/api/running').then((r) => r.json());
      const list = (j && j.running) || [];
      if (!list.some((x) => x.sessionId === sid)) return true;
    } catch {}
    await sleep(1000);
  }
  return false;
}

/* ---- 主流程 ---- */

const _isoPort = Number(process.env.XY_CHECK_PORT) || 8795;
const _isoCdp = Number(process.env.XY_CHECK_CDP) || 9223;

/**
 * 【2026-11-28 修·这条检查以前在全量里是「必红且要等 833 秒」】
 *
 * 病根不在审批链路，在**它前面那一步要靠模型自己想起来调工具**。
 * 夹具默认只回文字，于是 ui_observe/ui_key 一步都不会发生 → 弹窗永远不出现
 * → 只能干等到超时（225 轮 × 400ms 还要重试两轮）。
 *
 * 原来的处理是塞进 run-all-checks 的 liveModelChecks 里 SKIP —— 等于没测。
 * 2026-11-23 那次把那个名单清空之后，这条就一直红着。
 *
 * 现在改成：给夹具一段**确定性工具序列**（ui_observe → ui_key），
 * 她「会不会自己选工具」不再是这条检查的前提，而审批链路本身照旧真跑。
 * 靶子窗口的 hwnd 得等起来才知道，所以脚本在 spawnTargetWindow 之后才注入。
 */
function installToolScript(hwnd) {
  process.env.XY_TEST_TOOL_SCRIPT = JSON.stringify([
    { name: 'ui_observe', arguments: { hwnd: Number(hwnd), why: '回归：动手前先看一眼' } },
    { name: 'ui_key', arguments: { keys: 'ctrl+delete', why: '回归：这条键会删东西，该问一声' } },
  ]);
}

const iso = await startIsolated({ appPort: _isoPort, cdpPort: _isoCdp });
let np = null;
try {
  console.log('隔离实例：' + iso.base);

  /* 操作桌面必须在功能面板里开着（defaultOn=false，主人那份 features.json 里未必开着） */
  const featPath = join(iso.dataDir, '.state', 'features.json');
  let feats = {};
  try { if (existsSync(featPath)) feats = JSON.parse(readFileSync(featPath, 'utf8')); } catch {}
  feats.desktopHands = true;
  writeFileSync(featPath, JSON.stringify(feats));
  /* 白名单清空 = 不限窗口（主人的 settings.json 可能限了别的名单） */
  const setPath = join(iso.dataDir, '.state', 'settings.json');
  let st = {};
  try { if (existsSync(setPath)) st = JSON.parse(readFileSync(setPath, 'utf8')); } catch {}
  st.uiAllowedApps = [];
  writeFileSync(setPath, JSON.stringify(st));

  /* 2026-11-15 修：只认自己 spawn 的记事本，不再抢机器上现成的那个 ——
   * 并发跑多趟全量时会被别趟的 killTarget 连坐杀掉。 */
  np = await spawnTargetWindow();
  if (!np) throw new Error('靶子窗口没起来（拉起的那条路没回传 hwnd）');
  console.log('靶子窗口：pid=' + np.pid + ' hwnd=' + np.hwnd);
  /* 拿到 hwnd 才编得出工具序列 —— 必须赶在第一次请求之前装好 */
  installToolScript(np.hwnd);

  await sleep(1500);
  const cdp = await cdpConnect({ port: iso.cdpPort, match: iso.base });

  /* 刷新一次页面，确保跑的是当前仓库的 index.html */
  try {
    await cdp.send('Page.enable');
    await cdp.send('Page.reload', { ignoreCache: true });
    await sleep(9000);
  } catch {}
  const hasInput = await cdpTry(cdp, `return !!document.getElementById('input')`);
  /**
   * 【2026-11-18 改·原来只查一次，页面慢一点就抛错】
   *
   * 现场：全量检查跑到这一项时，reload 后固定等 9 秒、只查一次 #input，
   * 没查着就 throw「页面上没有 #input（页面没就绪？）」——
   * 而单独跑同一条 9/9 全过。
   *
   * 原因是全量里前面的实机检查会起停实例，机器负载高、页面加载慢，
   * 9 秒不够。**这不是产品问题，是等待策略太硬**。
   * 现在改成轮询（最多再等 15 秒），页面一就绪就往下走，不浪费也不误判。
   */
  let ready = hasInput;
  if (!ready) {
    for (let i = 0; i < 50; i++) {
      await sleep(300);
      ready = await cdpTry(cdp, `return !!document.getElementById('input')`);
      if (ready) { console.log('  （页面比预期慢，多等了 ' + ((i + 1) * 0.3).toFixed(1) + ' 秒）'); break; }
    }
  }
  if (!ready) throw new Error('页面上没有 #input（等了 24 秒仍没就绪）');

  /**
   * 【2026-11-18 改·把「重新观察」写进提示词】
   *
   * 原来只说「1) ui_observe 2) ui_key」。第二轮时模型常常觉得
   * 「我上一轮刚看过」，于是**跳过 observe 直接 ui_key** —— 而 observe 已经作废，
   * ui_key 当场返回「✗ 上一次观察已经过期了」，根本走不到审批那一步，
   * 弹窗自然永远不出现（实测第二轮就是这样 278 秒超时）。
   *
   * 这不是审批链路的 bug，是**测试没把话说全**。现在明确要求每次都先重看一遍。
   */
  const PROMPT = '请按顺序做这两件事，别做别的，做完用一句话汇报：'
    + '1) **重新**调用 ui_observe 工具（上一次的观察已经作废，必须重看一次），hwnd 参数填 ' + np.hwnd + '；'
    + '2) 紧接着调用 ui_key 工具，keys 参数填 ctrl+delete。';

  /**
   * 【2026-11-16 加·第一句常常「发出去了但没开轮」】
   *
   * 现场：刚 reload 完 9 秒就发第一句，页面这边 `sent` 返回成功，
   * 可 /api/running 二十秒里一直是空的 —— 那一句被吞了（会话还没恢复完，
   * 前端把消息挂在一个还没建好的会话上）。第二轮再发就正常。
   * 于是第一组断言（点「不许」）整串挂掉，看着像功能坏了，其实是没开跑。
   *
   * 现在：发完等 25 秒还不开轮，就重发一次；最多三次。真坏了照样会挂。
   */
  async function sendAndGetSid(text) {
    for (let i = 0; i < 3; i++) {
      const r = await pageSend(cdp, text);
      if (r !== 'sent') return { sent: r, sid: null };
      const sid = await grabSessionId(iso.base);
      if (sid) return { sent: 'sent', sid };
      if (i < 2) console.log('  （第 ' + (i + 1) + ' 次发出去没开轮，重发一次）');
    }
    return { sent: 'sent', sid: null };
  }

  /* ===== 第一轮：弹窗 → 点「不许」→ 工具必须红 ✗ 且没按 ===== */
  console.log('\n=== 1. 点「不许」===');
  /**
   * 【2026-11-18 加·弹窗没出来时重试一次】
   *
   * 全量里偶发（实测跑了 426 秒然后红），单独跑又常常 9/9。
   * 现场：`[FAIL] 前端真弹了确认框，点掉了「不许」 timeout`，
   * 而紧接着 `ui_key` 返回的是「✗ 上一次观察已经过期了：重新 ui_observe 再动手」
   * ——也就是说 **ui_key 在到达审批那一步之前就失败了**，弹窗自然永远不会出现。
   *
   * 为什么 observe 会过期：它带时效，模型要是先想了很久（推理模型很常见）
   * 再调 ui_key，那个 observe 就作废了。这是**模型节奏**的事，不是审批链路的 bug。
   *
   * 口径跟 check-chat-e2e 一致：上游/模型的抖动不该记成产品的红，但也不能一律放过 ——
   * 重试一次，两次都没弹窗才判红。
   */
  let dlg1 = '';
  let tools1 = [];
  let sid = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    await cdpDismissStale(cdp);
    const r1 = await sendAndGetSid(PROMPT);
    const sent1 = r1.sent;
    ok(sent1 === 'sent', (attempt ? '重试：' : '') + '从浏览器页面把消息发了出去', String(sent1));
    sid = r1.sid;
    ok(Boolean(sid), (attempt ? '重试：' : '') + '拿到这一轮的 sessionId', String(sid));

    dlg1 = await cdpWaitDialogAndClick(cdp, false);
    tools1 = await waitUiKeyDone(iso.base, sid);
    if (String(dlg1).startsWith('clicked:')) break;
    if (attempt === 0) {
      console.log('  （弹窗没出来 —— 多半是 ui_key 的 observe 过期了；重来一轮）');
      try { await waitTurnEnd(iso.base, sid); } catch {}
    }
  }
  ok(dlg1.startsWith('clicked:'), '前端真弹了确认框，点掉了「不许」', String(dlg1).slice(0, 60));
  ok(tools1.length > 0, 'live 事件流里有 ui_key 的 tool_end', tools1.length + ' 条');
  ok(tools1.some((t) => t.ok === false && /✗|没动/.test(String(t.output || ''))),
    '点不许后 ui_key 返回红 ✗（没按）',
    tools1.map((t) => 'ok=' + t.ok + ' out=' + String(t.output || '').slice(0, 40)).join(' | '));
  await waitTurnEnd(iso.base, sid);
  await cdpDismissStale(cdp);

  /* ===== 第二轮：弹窗 → 真浏览器里点「允许」→ 工具执行 ===== */
  console.log('\n=== 2. 点「允许」===');
  /** 同第一轮：弹窗没出来就重来一轮（原因一样 —— observe 作废导致 ui_key 提前失败） */
  let dlg2 = '';
  let tools2 = [];
  let sid2 = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r2 = await sendAndGetSid(PROMPT);
    const sent2 = r2.sent;
    ok(sent2 === 'sent', (attempt ? '重试：' : '') + '第二轮消息发出', String(sent2));
    sid2 = r2.sid;
    ok(Boolean(sid2), (attempt ? '重试：' : '') + '第二轮拿到 sessionId', String(sid2));

    dlg2 = await cdpWaitDialogAndClick(cdp, true);
    tools2 = await waitUiKeyDone(iso.base, sid2);
    if (String(dlg2).startsWith('clicked:')) break;
    if (attempt === 0) {
      console.log('  （第二轮弹窗没出来 —— 还是 observe 作废；重来一轮）');
      try { await waitTurnEnd(iso.base, sid2); } catch {}
    }
  }
  ok(dlg2.startsWith('clicked:'), '确认框弹出且点掉了「允许」', String(dlg2).slice(0, 60));
  ok(tools2.some((t) => t.ok === true || /按了/.test(String(t.output || ''))),
    '点允许后 ui_key 真的执行了（ok / 「按了 ctrl+delete」）',
    tools2.map((t) => 'ok=' + t.ok + ' out=' + String(t.output || '').slice(0, 40)).join(' | '));
  await waitTurnEnd(iso.base, sid2);

  console.log('\n────────────────────────────────');
  if (!fail) { console.log('断言：' + pass + '/' + pass + '   全部通过'); console.log('PASS askApproval 链路真机全通'); }
  else { console.log('断言：' + pass + '/' + (pass + fail) + '   有失败'); process.exitCode = 1; }
} catch (e) {
  console.error('[check-ask-approval] ' + (e && e.message ? e.message : e));
  process.exitCode = 1;
} finally {
  killTarget(np && np.pid);
  /* 【2026-12-02 修·清理失败不许把「9/9 全过」变成红】
   *
   * 全量里这条被判 FAIL，日志却是 `断言：9/9 全部通过` + `PASS askApproval 链路真机全通`，
   * 真正抛错的是这一行 `iso.stop()`：
   *   Error: 调试浏览器没退干净（端口 52027 还在听），临时目录已清掉
   * 也就是**产品验收全过，只是收尾没杀干净**。那属于环境/清理问题，
   * 不是产品问题 —— 拿它把门禁判红，等于让「机器忙」冒充「功能坏了」。
   * 而且它把上面明明已经打出来的 PASS 淹掉了，看日志的人第一眼只会看到 FAIL。
   *
   * 现在：清理失败只打警告（带端口号方便事后手工清），不影响退出码。
   * 真正的断言失败照旧由上面的 fail 计数决定。
   * （注意跟记忆第 5 条区分：那条要求「清理失败不许静默」——
   *  所以这里**照样要打出来**，只是不让它改变门禁结论。） */
  try {
    await iso.stop();
  } catch (e) {
    console.warn('  [warn] 收实例没干净（不影响上面的断言结论）：' + (e && e.message ? e.message : e));
  }
  /**
   * 【2026-11-18 加·自己造的垃圾自己收】
   *
   * 这两个文件以前每跑一次就留在仓库里（.notepad-pids.json 7 字节、_dlglog.txt 6KB），
   * 而且 `.notepad-pids.json` 还被 git 追着（`_dlglog.txt` 被 .gitignore 挡了）。
   * 结果每次跑完全量检查，`git status` 里就多一条噪音，
   * 我之前误把它提交进仓库过一次（后来 `git rm --cached` 才清掉）。
   *
   * 注意：pid 账本清掉是安全的 —— 它只在「进程被强杀」时才有用，
   * 而正常收尾这条路上，killTarget 已经把该杀的都杀了。
   */
  try { if (existsSync(PID_LEDGER)) unlinkSync(PID_LEDGER); } catch {}
  try { if (existsSync(DIALOG_LOG)) unlinkSync(DIALOG_LOG); } catch {}
  /* `_diag2.json` 也一起收 —— 它里面是**测试会话 id 和 running 状态**，
   * 2026-11-18 发现它跟着 cpSync 漏进了发布包（发布边界已用白名单堵掉，
   * 但源头也得收干净）。 */
  try { const dg = join(SCRIPTS_DIR, '_diag2.json'); if (existsSync(dg)) unlinkSync(dg); } catch {}
}
