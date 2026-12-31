/**
 * blender-launch.mjs — 【1.1.128】Blender 自动探测与自动拉起。
 *
 * 主人令：用 Blender MCP 不该「不知道 Blender 装哪就干瞪眼」。
 *   · 自动找：环境变量覆盖 → 上次记住的 → 正在运行的进程 → PATH(where) → 注册表 →
 *     Steam 游戏库（libraryfolders.vdf）→ Program Files\Blender Foundation；
 *   · 自动起：MCP 报连不上 localhost:9876 时，调用 ensureBlenderRunning()：
 *     9876 已开 = 已在跑直接过；Blender 开着但 9876 没开 = 不重复起窗口，报清楚；
 *     没开 = 用找到的 blender.exe 拉起（插件在打开时自动开 9876），等端口开门；
 *   · 探到的路径记到 .state/blender.json，下次直接用，不再满盘找。
 */
import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { config } from './config.mjs';

const stateFile = () => join(config.dataDir, '.state', 'blender.json');
const norm = (p) => String(p || '').trim().replace(/^"+|"+$/g, '').trim();
const isFile = (p) => { try { return Boolean(p) && statSync(p).isFile(); } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readBlenderPrefs() {
  try { return JSON.parse(readFileSync(stateFile(), 'utf8')) || {}; } catch { return {}; }
}
function saveBlenderExe(exe) {
  try { writeFileSync(stateFile(), JSON.stringify({ exe: String(exe), at: Date.now() }, null, 2)); } catch {}
}

/** 正在运行的 Blender 可执行文件全路径（拿不到返回空串）。 */
export function findRunningBlenderExe() {
  if (process.platform !== 'win32') return '';
  try {
    const script = "(Get-CimInstance Win32_Process -Filter \"Name='blender.exe'\" | Select-Object -First 1 -ExpandProperty ExecutablePath)";
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 6000, windowsHide: true });
    const p = norm(r && r.stdout);
    return isFile(p) ? p : '';
  } catch { return ''; }
}

/** 本机 Steam 库根目录（含 libraryfolders.vdf 里登记的其他盘）。 */
function steamRoots() {
  const out = [];
  const vdfSeen = new Set();
  for (const d of ['C', 'D', 'E', 'F', 'G', 'H']) {
    for (const r of [`${d}:\\Program Files (x86)\\Steam`, `${d}:\\Steam`, `${d}:\\SteamLibrary`]) {
      try {
        if (!existsSync(r)) continue;
        out.push(r);
        const vdf = join(r, 'steamapps', 'libraryfolders.vdf');
        if (existsSync(vdf) && !vdfSeen.has(vdf)) {
          vdfSeen.add(vdf);
          const txt = readFileSync(vdf, 'utf8');
          for (const m of txt.matchAll(/"path"\s+"([^"]+)"/g)) {
            const p = String(m[1] || '').replace(/\\\\/g, '\\');
            if (p) out.push(p);
          }
        }
      } catch { /* 单个目录读不到跳过 */ }
    }
  }
  return [...new Set(out)];
}

/** 从注册表读（App Paths / Steam App 365670 的卸载登记）。 */
function regBlenderCandidates() {
  if (process.platform !== 'win32') return [];
  const out = [];
  const queries = [
    ['reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\blender.exe', '/ve']],
    ['reg', ['query', 'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\blender.exe', '/ve']],
    ['reg', ['query', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 365670', '/v', 'InstallLocation']],
    ['reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 365670', '/v', 'InstallLocation']],
  ];
  for (const [cmd, args] of queries) {
    try {
      const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 3000, windowsHide: true });
      const txt = String(r && r.stdout || '');
      for (const line of txt.split(/\r?\n/)) {
        const m = line.match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/);
        if (!m) continue;
        let v = norm(m[1]);
        if (/\\blender\.exe$/i.test(v)) out.push(v);
        else if (v && existsSync(v)) out.push(join(v, 'blender.exe'));
      }
    } catch { /* 注册表没有就不推 */ }
  }
  return out;
}

/** 常见安装位置候选（按可能性排序，不做全盘递归）。 */
export function blenderExeCandidates() {
  const out = [];
  for (const root of steamRoots()) out.push(join(root, 'steamapps', 'common', 'Blender', 'blender.exe'));
  for (const d of ['C', 'D', 'E', 'F', 'G']) {
    for (const pf of ['Program Files', 'Program Files (x86)']) {
      const base = join(`${d}:\\`, pf, 'Blender Foundation');
      try {
        if (!existsSync(base)) continue;
        for (const name of readdirSync(base)) out.push(join(base, name, 'blender.exe'));
      } catch { /* 无权限跳过 */ }
    }
    out.push(join(`${d}:\\`, 'Blender', 'blender.exe'));
    out.push(join(`${d}:\\`, 'Program Files', 'Blender', 'blender.exe'));
  }
  return [...new Set(out)];
}

/**
 * 自动找 Blender 可执行文件（找到记进 .state/blender.json 并返回全路径；找不到返回空串）。
 * 顺序：env 覆盖 → 上次记住的 → 正在运行的进程 → where blender → 注册表 → 常见安装位置。
 */
export function findBlenderExe() {
  const env = norm(process.env.XY_BLENDER_EXE || process.env.BLENDER_EXE || '');
  if (isFile(env)) { saveBlenderExe(env); return env; }
  const saved = norm(readBlenderPrefs().exe);
  if (isFile(saved)) return saved;
  const running = findRunningBlenderExe();
  if (running) { saveBlenderExe(running); return running; }
  try {
    const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['blender'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    for (const line of String(r && r.stdout || '').split(/\r?\n/)) {
      const p = norm(line);
      if (isFile(p)) { saveBlenderExe(p); return p; }
    }
  } catch { /* 没有 where 命令就算了 */ }
  for (const p of [...regBlenderCandidates(), ...blenderExeCandidates()]) {
    if (isFile(p)) { saveBlenderExe(p); return p; }
  }
  return '';
}

/** 本机 Blender 插件目录里有没有装 MCP 插件（blender_mcp*.py）。 */
export function findBlenderAddonCopies() {
  const out = [];
  try {
    const base = join(process.env.APPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Roaming'), 'Blender Foundation', 'Blender');
    if (existsSync(base)) {
      for (const ver of readdirSync(base)) {
        for (const sub of ['scripts\\addons', 'scripts\\addons_core']) {
          const dir = join(base, ver, sub);
          try {
            if (!existsSync(dir)) continue;
            for (const f of readdirSync(dir)) {
              if (/^blender[_-]?mcp.*\.py$/i.test(f)) out.push(join(dir, f));
            }
          } catch { /* 跳过 */ }
        }
      }
    }
  } catch { /* 查不到就是空 */ }
  return out;
}

/** 端口通不通（9876 是 Blender addon 的 TCP 监听口）。 */
export function portOpen(port = 9876, host = '127.0.0.1', timeoutMs = 600) {
  return new Promise((resolve) => {
    let done = false;
    const s = net.connect({ port, host });
    const fin = (v) => { if (done) return; done = true; try { s.destroy(); } catch {} resolve(v); };
    s.setTimeout(timeoutMs, () => fin(false));
    s.once('connect', () => fin(true));
    s.once('error', () => fin(false));
  });
}

/**
 * 保证 Blender 在跑（9876 有服务）。
 * opts: { port=9876, host='127.0.0.1', waitMs=30000, dryRun=false, exe='' }
 * 返回 { ok, alreadyRunning?, launched?, exe?, reason?, waitedMs?, addon? }
 */
export async function ensureBlenderRunning(opts = {}) {
  const port = Number(opts.port) || 9876;
  const host = String(opts.host || '127.0.0.1');
  if (await portOpen(port, host, 500)) return { ok: true, alreadyRunning: true, port };
  const running = opts.exe ? '' : findRunningBlenderExe();
  const exe = norm(opts.exe) || running || findBlenderExe();
  if (!exe) {
    return { ok: false, reason: 'blender-not-found', port, searched: 'running/where/registry/Steam/ProgramFiles', addon: findBlenderAddonCopies() };
  }
  if (running && !opts.exe) {
    return { ok: false, reason: 'running-no-addon', exe: running, port, addon: findBlenderAddonCopies() };
  }
  if (opts.dryRun) return { ok: true, dryRun: true, wouldLaunch: true, exe, port };
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    return { ok: false, reason: 'spawn-failed', exe, error: String((e && e.message) || e) };
  }
  const waitMs = Number(opts.waitMs) > 0 ? Number(opts.waitMs) : 30000;
  const t0 = Date.now();
  while (Date.now() - t0 < waitMs) {
    await sleep(600);
    if (await portOpen(port, host, 500)) return { ok: true, launched: true, exe, waitedMs: Date.now() - t0, port };
  }
  return { ok: false, reason: 'port-not-open', exe, waitedMs: Date.now() - t0, port, addon: findBlenderAddonCopies() };
}

/** 给模型/日志看的一句话说明（中文，不泄露内部栈）。 */
export function explainBlenderEnsure(res) {
  const r = res || {};
  if (r.ok && r.alreadyRunning) return 'Blender 已经在运行（9876 端口可连）。';
  if (r.ok && r.launched) return '已自动找到并启动 Blender（' + r.exe + '），9876 端口已就绪。';
  if (r.ok && r.dryRun) return '已找到 Blender：' + r.exe + '（演练模式，未真的启动）。';
  if (r.reason === 'blender-not-found') return '自动找 Blender 没找到（查过正在运行的进程、PATH、注册表、Steam 库、Program Files）。可以用 run_command 在常见盘搜 blender.exe，或让主人确认安装目录（也可设环境变量 XY_BLENDER_EXE 指过去）。';
  if (r.reason === 'running-no-addon') return 'Blender 正在运行（' + r.exe + '），但 9876 端口没开——请在 Blender 里按 N → MCP for Blender → Start MCP Server（或在 Edit→Preferences→Add-ons 启用 Interface: MCP for Blender 后重启 Blender）。';
  if (r.reason === 'port-not-open') return '已自动启动 Blender（' + r.exe + '），但等了 ' + Math.round((Number(r.waitedMs) || 0) / 1000) + ' 秒 9876 端口还没开' + (Array.isArray(r.addon) && r.addon.length ? '' : '（没在 Blender 插件目录发现 MCP 插件文件，可能还没装/没启用）') + '——请在 Blender 里 N → MCP for Blender → Start MCP Server，或在 Preferences → Add-ons 启用 Interface: MCP for Blender。';
  if (r.reason === 'spawn-failed') return '找到了 Blender（' + r.exe + '）但拉起失败：' + (r.error || '未知错误');
  return 'Blender 自动检查未成功：' + JSON.stringify(r).slice(0, 160);
}
