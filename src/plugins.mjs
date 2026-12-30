// 插件仓库 + 外观设置（主题 / 壁纸 / 功能插件，2026-11-11）。
//
// 【形态】
//   每个插件 = <数据目录>/plugins/<id>/ 目录，里面必须有 plugin.json：
//     {
//       "id": "night-ink",            // 目录名一致
//       "type": "theme",              // theme | wallpaper | feature
//       "name": "夜青",
//       "version": "1.0.0",
//       "description": "一句话说明",
//       "entry": "main.js",           // 可选，前端模块脚本
//       "css": "style.css"            // 可选，前端样式
//     }
//   启用状态存 <数据目录>/.state/plugins.json；外观（用哪个主题/壁纸、导航栏收没收起）
//   存 <数据目录>/.state/appearance.json。
//
// 【为什么插件放数据目录而不是打包进 asar】
// asar 只读、升级会被覆盖；插件是主人自己的东西，要能装、能删、能改。
//
// 【内置主题不走这套】内置主题直接在前端用 CSS 变量定义（见 public/ui/appearance.js），
// 免得「出厂状态还要先拷文件」；磁盘插件只放增量。

import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, statSync, rmSync, cpSync, chmodSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve, extname, basename, normalize, dirname } from 'node:path';
import { config } from './config.mjs';

const PLUGINS_DIR = join(config.dataDir, 'plugins');
const STATE_FILE = join(config.dataDir, '.state', 'plugins.json');
const APPEARANCE_FILE = join(config.dataDir, '.state', 'appearance.json');

/* ---------------- 状态读写 ---------------- */

function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  try { mkdirSync(resolve(file, '..'), { recursive: true }); } catch {}
  writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function enabledMap() {
  const s = readJson(STATE_FILE, {});
  return (s && typeof s.enabled === 'object' && s.enabled) || {};
}
function setEnabled(id, on) {
  const s = readJson(STATE_FILE, {});
  const m = (s.enabled = s.enabled || {});
  if (on) m[id] = true; else delete m[id];
  writeJson(STATE_FILE, s);
}

/* ---------------- 插件清单 ---------------- */

/** 读一个插件目录的 plugin.json；不合法就返回 null（宁可少列一个，不给前端塞脏数据） */
function readPluginMeta(dir, id) {
  const file = join(dir, 'plugin.json');
  if (!existsSync(file)) return null;
  let m = null;
  try { m = JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  if (!['theme', 'wallpaper', 'feature'].includes(m.type)) return null;
  const name = String(m.name || '').trim() || id;
  return {
    id: String(m.id || id),
    type: m.type,
    name,
    version: String(m.version || '1.0.0'),
    description: String(m.description || ''),
    entry: m.entry ? String(m.entry) : '',
    css: m.css ? String(m.css) : '',
    /* 主题插件可以自带一组预览色（{bg,panel,border,text,accent}），面板上的色带就用它；
     * 不写的话前端自己去扫它的 CSS —— 前端一次都扫不出来才显示斜纹占位。 */
    preview: m.preview && typeof m.preview === 'object' ? m.preview : null,
    // wallpaper 专用：{ kind:'image'|'video', file:'bg.jpg' }（相对插件目录）
    wallpaper: m.type === 'wallpaper' && m.wallpaper && m.wallpaper.file
      ? { kind: m.wallpaper.kind === 'video' ? 'video' : 'image', file: String(m.wallpaper.file) }
      : null,
    builtin: false,
    dir,
  };
}

/** 磁盘上所有的插件（目录名 = id，读取失败/不合法的跳过） */
export function listPlugins() {
  const out = [];
  let names = [];
  try { names = readdirSync(PLUGINS_DIR); } catch { return out; }
  for (const name of names) {
    const dir = join(PLUGINS_DIR, name);
    try { if (!statSync(dir).isDirectory()) continue; } catch { continue; }
    const meta = readPluginMeta(dir, name);
    if (meta) out.push(meta);
  }
  return out;
}

/* 【1.1.92 补·检查鱼做的 StudioTwin】登记进插件页。
 *
 * 背景（2026-12-28 主人报「插件页里没有她做的那个插件」）：检查鱼在会话里把
 * StudioTwin 装好了——本地桥 D:\模型\studiotwin\bridge\studiotwin-mcp-bridge.mjs、
 * 技能 realtwin/studiotwin-mcp-skill 也装了，.state/mcp.json 里 studi otwin 一项
 * 也注册了；但插件页列的是 <数据目录>/plugins 手工插件，MCP 那套没有登记入口，
 * 所以主人看不到、关不掉、也找不到填 Key 的地方。
 *
 * 这里做一份**程序登记**（不是插件目录文件夹）：id=studiotwin、type=feature，
 * 并进 pluginsView 清单；启用状态直接读 .state/mcp.json 里 studi otwin 的
 * enabled 字段（mcp.mjs:89 认 enabled:false 跳过该 server），开关写回同一份配置，
 * 不另存第二套启停状态。桥文件缺失时由 ensureStudioTwinBridge 写回内置桥，
 * mcp.json 里没有这一项时由 ensureStudioTwinRegistered 补登记（都只补缺、
 * 绝不覆盖主人已改的）。项目页（地址/说明/填 Key）走 server.mjs 的
 * /api/plugins/studiotwin/* 三条接口。 */
export const STUDIOTWIN_ID = 'studiotwin';
export const STUDIOTWIN_BRIDGE_DIR = 'D:\\模型\\studiotwin\\bridge';
export const STUDIOTWIN_BRIDGE_FILE = 'D:\\模型\\studiotwin\\bridge\\studiotwin-mcp-bridge.mjs';
export const STUDIOTWIN_KEY_FILE = 'D:\\模型\\studiotwin\\密钥\\密钥.txt';
export const STUDIOTWIN_MCP_URL = 'https://api.studiotwin.ai/mcp';

function mcpConfigFile() {
  return join(config.dataDir, '.state', 'mcp.json');
}
function readMcpRaw() {
  const s = readJson(mcpConfigFile(), null);
  return (s && typeof s === 'object') ? s : { enabled: true, servers: [] };
}
function writeMcpRaw(raw) {
  writeJson(mcpConfigFile(), raw);
}
function studioTwinRow() {
  const raw = readMcpRaw();
  const list = Array.isArray(raw.servers) ? raw.servers : [];
  const row = list.find((s) => s && s.id === STUDIOTWIN_ID) || null;
  return row;
}
/** StudioTwin 当前是否启用：mcp.json 里有项且没被 enabled:false 关掉才算开；
 * 没项默认视为没装好（界面显「已停用」，点开项目页能补登记）。 */
export function studioTwinEnabled() {
  const row = studioTwinRow();
  if (!row) return false;
  return row.enabled !== false;
}
/** 项目页状态：桥在不在、mcp 登记在不在、Key 填没填（只报在/不在，绝不回显 Key 本身）。 */
export function studioTwinStatus() {
  const row = studioTwinRow();
  let keySet = false;
  try { keySet = existsSync(STUDIOTWIN_KEY_FILE) && String(readFileSync(STUDIOTWIN_KEY_FILE, 'utf8')).trim().length > 0; } catch { keySet = false; }
  let bridgeOk = false;
  try { bridgeOk = existsSync(STUDIOTWIN_BRIDGE_FILE); } catch { bridgeOk = false; }
  return {
    id: STUDIOTWIN_ID,
    name: 'StudioTwin',
    registered: Boolean(row),
    enabled: studioTwinEnabled(),
    bridgeOk,
    keySet,
    mcpUrl: STUDIOTWIN_MCP_URL,
    bridgeFile: STUDIOTWIN_BRIDGE_FILE,
    keyFile: STUDIOTWIN_KEY_FILE,
  };
}
/** 带上内置桥正文：检查鱼已写的桥为正本，这里只在桥缺失时写回同口径的一份，
 * 让「没装过桥的机器」点开项目页也能一键补齐；已有桥绝不覆盖。 */
export function ensureStudioTwinBridge() {
  try {
    if (existsSync(STUDIOTWIN_BRIDGE_FILE)) return true;
    mkdirSync(STUDIOTWIN_BRIDGE_DIR, { recursive: true });
    writeFileSync(STUDIOTWIN_BRIDGE_FILE, STUDIOTWIN_BRIDGE_SRC, 'utf8');
    return true;
  } catch { return false; }
}
/** mcp.json 里没有 studi otwin 项时补登记（带桥路径与间隔）；已有项不动。 */
export function ensureStudioTwinRegistered() {
  const raw = readMcpRaw();
  if (!Array.isArray(raw.servers)) raw.servers = [];
  if (raw.enabled !== true) raw.enabled = true;
  if (raw.servers.some((s) => s && s.id === STUDIOTWIN_ID)) return true;
  raw.servers.push({
    id: STUDIOTWIN_ID,
    command: 'node',
    args: [STUDIOTWIN_BRIDGE_FILE],
    allowAnyCommand: true,
    timeoutMs: 120000,
    description: 'StudioTwin 远程 MCP（https://api.studiotwin.ai/mcp，经本地 stdio 桥转发，密钥在 D:\\模型\\studiotwin\\密钥\\密钥.txt）',
  });
  try { writeMcpRaw(raw); return true; } catch { return false; }
}
/** 插件页开关：写 mcp.json 那一项的 enabled（删字段 = 开）。返回最新状态。 */
export function setStudioTwinEnabled(on) {
  ensureStudioTwinBridge();
  ensureStudioTwinRegistered();
  const raw = readMcpRaw();
  const row = (Array.isArray(raw.servers) ? raw.servers : []).find((s) => s && s.id === STUDIOTWIN_ID);
  if (!row) return { ok: false, error: 'StudioTwin 还没登记进 MCP 配置' };
  if (on) delete row.enabled; else row.enabled = false;
  raw.enabled = true;
  try { writeMcpRaw(raw); } catch (e) { return { ok: false, error: '写不进 MCP 配置：' + String((e && e.message) || e) }; }
  return { ok: true, enabled: studioTwinEnabled() };
}
/** 项目页填 Key：只写密钥文件，不回显、不写日志。主人粘的整串原样存
 *（桥的 extractKey 自己认 JSON/纯文本/st_ 前缀）。 */
export function saveStudioTwinKey(key) {
  const k = String(key || '').trim();
  if (!k) return { ok: false, error: 'Key 是空的（没有写进去，原来的那把没动）' };
  try {
    mkdirSync(resolve(STUDIOTWIN_KEY_FILE, '..'), { recursive: true });
    writeFileSync(STUDIOTWIN_KEY_FILE, k + '\n', 'utf8');
  } catch (e) {
    return { ok: false, error: '写不进密钥文件：' + String((e && e.message) || e) };
  }
  ensureStudioTwinBridge();
  ensureStudioTwinRegistered();
  return { ok: true, starter: studioTwinStatus() };
}

/* 【1.1.92 补·主人令内置 Blender MCP】跟 StudioTwin 一个口径：程序登记进插件页，
 * 启停写 .state/mcp.json 里 blender 那一项的 enabled（mcp.mjs 读到 false 跳过），
 * 不另存第二套状态。跟 StudioTwin 的区别：没有本地桥，也没有要填的 Key——
 * Blender MCP 是本机服务（uvx mcp-for-blender 起一个 stdio 服务进程，它再去连
 * 正在开着的 Blender 图形窗口 localhost:9876 的 addon）。 */
export const BLENDER_ID = 'blender';
export const BLENDER_REPO_URL = 'https://github.com/ahujasid/mcp-for-blender';
export const BLENDER_SETUP_CMD = 'uvx mcp-for-blender setup';
export const BLENDER_INSTALL_ADDON_CMD = 'uvx mcp-for-blender install-addon';
export const BLENDER_SERVE_CMD = ['mcp-for-blender'];

/* 【1.1.109 补·主人截图报 uvx ENOENT】「跑 setup」以前只会裸 spawn uvx——本机没装
 * uv 的主人点下去只会看到 spawn uvx ENOENT，文案说「缺 uv 装 uv」但代码并不会装。
 * 现在 PATH 里找不到 uvx 时，自动下载官方 uv 到数据目录托管目录（runtime/uv/），
 * 解压即用、不改系统 PATH；登记也改成这个绝对路径（桌面跑服务时直接能找到，
 * 不靠 PATH）。setup 仍是交互挑客户端的，托管 uv 装好后自动改跑非交互的
 * install-addon（装好 Blender 插件），并在返回文案里明说小鱼这条登记已对齐。 */
const UV_DIR = join(config.dataDir, 'runtime', 'uv');
const UV_EXE_NAME = process.platform === 'win32' ? 'uvx.exe' : 'uvx';
const uvManagedExe = () => join(UV_DIR, UV_EXE_NAME);
let uvEnsurePromise = null;

function uvAssetName() {
  const a = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `uv-${a}-pc-windows-msvc.zip`;
  if (process.platform === 'darwin') return `uv-${a}-apple-darwin.tar.gz`;
  return `uv-${a}-unknown-linux-gnu.tar.gz`;
}
function findUvExe(root, name, depth) {
  if (depth > 3) return '';
  let entries = [];
  try { entries = readdirSync(root, { withFileTypes: true }); } catch { return ''; }
  for (const e of entries) {
    const p = join(root, e.name);
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) {
      try { if (statSync(p).size > 1024 * 1024) return p; } catch {}
    }
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findUvExe(join(root, e.name), name, depth + 1);
      if (hit) return hit;
    }
  }
  return '';
}
function uvxOnPath() {
  try {
    const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['uvx'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    if (r && r.status === 0) {
      const first = String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
      return { ok: true, path: first };
    }
  } catch {}
  return { ok: false, path: '' };
}
/** 托管 uv 的绝对路径（已下载才有）；没下载就先查 PATH，两边都没有返回空串。 */
export function blenderUvxPath() {
  const m = uvManagedExe();
  try { if (existsSync(m) && statSync(m).size > 1024 * 1024) return m; } catch {}
  const p = uvxOnPath();
  return p.ok ? p.path : '';
}
/** PATH 与托管目录都没有 uvx 时，下载官方包解压到 runtime/uv/。并发调用共用一个 Promise。
 * 校验：下载后查 .sha256 旁文件比对，拿不到校验值不放行；解压只认 zip/tar.gz 官方包。 */
export function ensureUvManaged() {
  const cur = blenderUvxPath();
  if (cur) return Promise.resolve(cur);
  if (uvEnsurePromise) return uvEnsurePromise;
  uvEnsurePromise = (async () => {
    const asset = uvAssetName();
    const base = `https://github.com/astral-sh/uv/releases/latest/download/${asset}`;
    const zipPath = join(UV_DIR, '_dl', asset);
    mkdirSync(join(UV_DIR, '_dl'), { recursive: true });
    const res = await fetch(base, { redirect: 'follow' });
    if (!res || !res.ok) throw new Error(`下载 uv 失败（HTTP ${res && res.status}）：${base}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error('下载到的 uv 包是空的');
    let wantSha = '';
    try {
      const sr = await fetch(base + '.sha256', { redirect: 'follow' });
      if (sr && sr.ok) {
        const m = Buffer.from(await sr.arrayBuffer()).toString('utf8').match(/[0-9a-f]{64}/i);
        if (m) wantSha = m[0].toLowerCase();
      }
    } catch {}
    if (!wantSha) throw new Error('拿不到 uv 包的 sha256 校验值，不敢装（官方 .sha256 文件取不到）');
    const gotSha = createHash('sha256').update(buf).digest('hex');
    if (gotSha !== wantSha) throw new Error(`uv 包校验对不上（期望 ${wantSha.slice(0, 12)}…，实际 ${gotSha.slice(0, 12)}…），已拒绝安装`);
    writeFileSync(zipPath, buf);
    const t = spawnSync('tar', ['-xf', zipPath, '-C', UV_DIR], { encoding: 'utf8', timeout: 120000, windowsHide: true });
    if (!t || t.status !== 0) throw new Error('解压 uv 包失败：' + String((t && (t.stderr || t.stdout)) || 'tar 不可用').trim().slice(0, 300));
    const found = findUvExe(UV_DIR, UV_EXE_NAME, 0);
    if (!found) throw new Error('uv 包解压完没找到 uvx 可执行文件');
    if (found !== uvManagedExe()) {
      let flat = uvManagedExe();
      try { mkdirSync(UV_DIR, { recursive: true }); cpSync(found, flat); } catch { flat = found; }
    }
    try { if (process.platform !== 'win32') chmodSync(uvManagedExe(), 0o755); } catch {}
    try { rmSync(join(UV_DIR, '_dl'), { recursive: true, force: true }); } catch {}
    return uvManagedExe();
  })().finally(() => { uvEnsurePromise = null; });
  return uvEnsurePromise;
}
/** 有托管 PATH 里的 uvx 就返回可执行路径（PATH 的返回 'uvx' 裸名）；都没有返回空串。
 *  跑 setup/install-addon 前调用：先查现成、再自举下载。 */
export async function resolveBlenderUvx() {
  const cur = blenderUvxPath();
  if (cur) return cur;
  return ensureUvManaged();
}

function blenderRow() {
  const raw = readMcpRaw();
  const list = Array.isArray(raw.servers) ? raw.servers : [];
  return list.find((s) => s && s.id === BLENDER_ID) || null;
}
export function blenderEnabled() {
  const row = blenderRow();
  if (!row) return false;
  return row.enabled !== false;
}
/** 项目页状态：登记在不在、启用没启用、uvx 在不在 PATH（只查得到命令这一步，
 * 不真起服务——起服务要连本机 Blender，查不到就老实报摸不到）。 */
export function blenderStatus() {
  const row = blenderRow();
  const uvxPath = blenderUvxPath();
  const uvxOk = Boolean(uvxPath);
  return {
    id: BLENDER_ID,
    name: 'Blender MCP',
    registered: Boolean(row),
    enabled: blenderEnabled(),
    uvxOk,
    uvxPath,
    installAddonCmd: BLENDER_INSTALL_ADDON_CMD,
    repoUrl: BLENDER_REPO_URL,
    serveCmd: BLENDER_SETUP_CMD.replace(' setup', ''),
    setupCmd: BLENDER_SETUP_CMD,
    port: 9876,
  };
}
/** mcp.json 里没有 blender 项时补登记。已有项里 command 还是裸 'uvx' 且本机已定位到
 *  托管 uvx 时，顺手升级成绝对路径（allowAnyCommand: true）——这是 1.1.109 修 ENOENT
 *  的关键：桌面进程 PATH 里找不到裸 uvx 时，绝对路径直接能起服务。主人已改过的
 *  绝对路径原样保留不覆盖。 */
export function ensureBlenderRegistered() {
  const raw = readMcpRaw();
  if (!Array.isArray(raw.servers)) raw.servers = [];
  if (raw.enabled !== true) raw.enabled = true;
  const existing = raw.servers.find((s) => s && s.id === BLENDER_ID);
  if (existing) {
    const isBare = !/[:/\\]/.test(String(existing.command || ''));
    if (isBare) {
      const p = blenderUvxPath();
      if (p && /[:/\\]/.test(p)) {
        existing.command = p;
        existing.allowAnyCommand = true;
        try { writeMcpRaw(raw); } catch {}
      }
    }
    return true;
  }
  const p = blenderUvxPath();
  const useAbs = p && /[:/\\]/.test(p);
  raw.servers.push({
    id: BLENDER_ID,
    command: useAbs ? p : 'uvx',
    ...(useAbs ? { allowAnyCommand: true } : {}),
    args: BLENDER_SERVE_CMD,
    timeoutMs: 120000,
    description: 'Blender MCP（ahujasid/mcp-for-blender，uvx mcp-for-blender 起服务，连本机开着的 Blender 图形窗口 localhost:9876）',
  });
  try { writeMcpRaw(raw); return true; } catch { return false; }
}
/** 插件页开关：写 mcp.json 那一项的 enabled（删字段 = 开）。返回最新状态。 */
export function setBlenderEnabled(on) {
  ensureBlenderRegistered();
  const raw = readMcpRaw();
  const row = (Array.isArray(raw.servers) ? raw.servers : []).find((s) => s && s.id === BLENDER_ID);
  if (!row) return { ok: false, error: 'Blender 还没登记进 MCP 配置' };
  if (on) delete row.enabled; else row.enabled = false;
  raw.enabled = true;
  try { writeMcpRaw(raw); } catch (e) { return { ok: false, error: '写不进 MCP 配置：' + String((e && e.message) || e) }; }
  return { ok: true, enabled: blenderEnabled() };
}
/** 跑官方 setup（1.1.109 改口）：
 *  · 本机没 uvx 时先自举下载托管 uv（require 网络，最多等下载完成）；
 *  · setup 是交互挑客户端的，服务端无终端跑不起来挑窗那步——自举后改跑非交互的
 *    `install-addon`（装好 Blender addon），已在 PATH 的 uvx 则照常尝试 setup；
 *  · 跑完把本条登记的 command 对齐成实际用到的 uvx 绝对路径（下次起服务不靠 PATH）；
 *  · 完整输出回给前端，失败原样报不吞、不假装成功。 */
export async function runBlenderSetup() {
  ensureBlenderRegistered();
  let exe = '';
  let bootstrapped = false;
  try {
    exe = await resolveBlenderUvx();
  } catch (e) {
    return { ok: false, error: '没找到 uvx，自动下载托管 uv 也失败：' + String((e && e.message) || e) + '（可联网后重试，或自己装 uv：https://docs.astral.sh/uv/getting-started/installation/ ，再在终端跑：' + BLENDER_SETUP_CMD + '）', output: '' };
  }
  bootstrapped = Boolean(exe) && /[:/\\]/.test(exe) && !uvxOnPath().ok;
  const useArgs = bootstrapped ? ['mcp-for-blender', 'install-addon'] : ['mcp-for-blender', 'setup'];
  const hit = await runUvxCapture(exe, useArgs, 120000);
  if (hit.ok && /[:/\\]/.test(exe)) {
    try {
      const raw = readMcpRaw();
      const row = (Array.isArray(raw.servers) ? raw.servers : []).find((x) => x && x.id === BLENDER_ID);
      if (row) { row.command = exe; row.allowAnyCommand = true; writeMcpRaw(raw); }
    } catch {}
  }
  const note = bootstrapped
    ? '已自动下载托管 uv 到本机并跑完非交互安装（install-addon）——Blender 插件装好了；小鱼的 Blender 登记已改成这个 uvx 的绝对路径。桌面/其他 MCP 客户端要挑客户端配置的话，在终端跑：' + BLENDER_SETUP_CMD
    : '';
  return { ...hit, ...(note ? { note } : {}) };
}
function runUvxCapture(exe, args, timeoutMs) {
  return new Promise((res) => {
    let out = '';
    let done = false;
    const finish = (payload) => { if (!done) { done = true; res(payload); } };
    let child = null;
    try {
      child = spawn(exe, args, { windowsHide: true, timeout: 0, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      finish({ ok: false, error: '起不了 uvx：' + String((e && e.message) || e) + '（手动装 uv：https://docs.astral.sh/uv/getting-started/installation/ ）', output: out });
      return;
    }
    const cap = (d) => { out = (out + String(d || '')).slice(-8000); };
    try { child.stdout.on('data', cap); } catch {}
    try { child.stderr.on('data', cap); } catch {}
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish({ ok: false, error: 'setup 超时（120 秒还没完——它可能在等终端里挑客户端，请在本机终端里跑：' + BLENDER_SETUP_CMD + '）', output: out });
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      finish({ ok: false, error: 'uvx 起不来：' + String((e && e.message) || e) + '（先装 uv，或在终端里跑：' + BLENDER_SETUP_CMD + '）', output: out });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) finish({ ok: true, output: out });
      else finish({ ok: false, error: 'setup 退出码 ' + code + '（在终端里跑 ' + BLENDER_SETUP_CMD + ' 看完整输出）', output: out });
    });
  });
}

/* 内置桥正文：跟检查鱼写在 D:\模型\studiotwin\bridge\studiotwin-mcp-bridge.mjs
 * 的那份同口径（stdio 逐行 JSON-RPC → 无状态 Streamable HTTP 转发，密钥从
 * 环境变量或密钥文件读）。只有桥文件缺失时才写回，已有桥绝不覆盖。 */
const STUDIOTWIN_BRIDGE_SRC = `// StudioTwin 远程 MCP -> stdio 转发桥（小鱼Agent 内置登记，桥缺失时补写）
// 小鱼Agent 的 MCP 客户端只支持 stdio，而 https://api.studiotwin.ai/mcp 是
// 无状态 Streamable HTTP。本桥读 stdin 逐行 JSON-RPC，逐条 POST 到远程端点，
// 把响应按行写回 stdout。密钥从环境变量 STUDIOTWIN_API_KEY 或密钥文件读，绝不回显。
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const ENDPOINT = process.env.STUDIOTWIN_MCP_URL || 'https://api.studiotwin.ai/mcp';
const KEY_FILE = process.env.STUDIOTWIN_KEY_FILE || 'D:\\\\模型\\\\studiotwin\\\\密钥\\\\密钥.txt';
function extractKey(raw) {
  if (!raw) return '';
  const s = String(raw).replace(/^\\uFEFF/, '').trim();
  if (!s) return '';
  try {
    const j = JSON.parse(s);
    if (j && typeof j === 'object') {
      for (const k of ['apiKey', 'api_key', 'key', 'token', 'studiotwin', 'secret']) if (j[k] && String(j[k]).trim()) return String(j[k]).trim();
      for (const v of Object.values(j)) if (v && String(v).trim()) return String(v).trim();
    }
  } catch {}
  const m = s.match(/st_[A-Za-z0-9_\\-]+/);
  if (m) return m[0];
  const eq = s.lastIndexOf('=');
  if (eq >= 0 && eq < s.length - 1) return s.slice(eq + 1).trim().split(/\\s+/)[0];
  return s.split(/\\s+/)[0];
}
function loadKey() {
  const fromEnv = (process.env.STUDIOTWIN_API_KEY || '').trim();
  if (fromEnv) return fromEnv;
  try { return extractKey(readFileSync(KEY_FILE, 'utf8')); } catch { return ''; }
}
const API_KEY = loadKey();
function parseBody(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch {}
  let last = null;
  for (const line of t.split(/\\r?\\n/)) {
    const l = line.trim();
    if (l.startsWith('data:')) {
      const d = l.slice(5).trim();
      if (d && d !== '[DONE]') { try { last = JSON.parse(d); } catch {} }
    }
  }
  return last;
}
async function forward(payload) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream', 'x-api-key': API_KEY },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) {
    const p = parseBody(text);
    if (p && p.error) return p;
    return { jsonrpc: '2.0', id: payload.id !== undefined ? payload.id : null, error: { code: -32603, message: 'StudioTwin MCP HTTP ' + res.status + ': ' + String(text).slice(0, 200) } };
  }
  return parseBody(text);
}
let chain = Promise.resolve();
const rl = createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const t = String(line || '').trim();
  if (!t) return;
  chain = chain.then(async () => {
    let payload = null;
    try { payload = JSON.parse(t); } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\\n');
      return;
    }
    try {
      const out = await forward(payload);
      if (out) process.stdout.write(JSON.stringify(out) + '\\n');
    } catch (e) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: payload.id !== undefined ? payload.id : null, error: { code: -32603, message: String((e && e.message) || e) } }) + '\\n');
    }
  });
});
`;

/** 给界面的清单：带上启用状态，剥掉本地路径。
 * 【1.1.92】首位并入 StudioTwin 程序登记（检查鱼产物），它的启用状态读 mcp.json。 */
export function pluginsView() {
  const enabled = enabledMap();
  const disk = listPlugins().map(({ dir, ...rest }) => ({ ...rest, enabled: Boolean(enabled[rest.id]) }));
  const bl = {
    id: BLENDER_ID,
    type: 'feature',
    name: 'Blender MCP（建模）',
    version: '1.0.0',
    description: '在正在开着的 Blender 图形窗口里跑 Python、建物体、查场景、看画面——走 uvx mcp-for-blender 起的本机服务（连 localhost:9876 的 addon）。主人令内置，点「项目」看地址、安装命令与状态。',
    entry: '',
    css: '',
    preview: null,
    wallpaper: null,
    builtin: true,
    mcp: true,
    mcpUrl: BLENDER_REPO_URL,
    project: true,
    enabled: blenderEnabled(),
  };
  const st = {
    id: STUDIOTWIN_ID,
    type: 'feature',
    name: 'StudioTwin（云端资产生成）',
    version: '1.0.0',
    description: '云端生成概念图、环境贴图、PBR 材质、3D 网格、角色动作、音效/音乐/混音、视频——走官方远程 MCP（https://api.studiotwin.ai/mcp），本地桥转发。检查鱼装的，点「项目」看地址与填 Key。',
    entry: '',
    css: '',
    preview: null,
    wallpaper: null,
    builtin: true,
    mcp: true,
    mcpUrl: STUDIOTWIN_MCP_URL,
    project: true,
    enabled: studioTwinEnabled(),
  };
  const sc = {
    id: SCULTA_ID,
    type: 'feature',
    name: 'Sculta MCP（几何/工业零件建模）',
    version: '0.6.0',
    description: '无头脚本3D建模（Sculta-Pipe）：文本脚本生成可校验的零件模型、预览图与 CAD 文件，四工具 eval/inspect/tx/export。几何/工业零件类任务默认走它（根目录锁定沙箱）；其余建模走 Blender。',
    entry: '',
    css: '',
    preview: null,
    wallpaper: null,
    builtin: true,
    mcp: true,
    mcpUrl: SCULTA_REPO_URL,
    project: false,
    enabled: scultaEnabled(),
  };
  return [bl, st, sc, ...disk];
}

/** 前端加载插件文件用：校验路径别跑出插件目录 */
export function pluginFile(id, rel) {
  const clean = normalize(String(rel || '')).replace(/^(\.\.[/\\])+/, '');
  const abs = resolve(PLUGINS_DIR, id, clean);
  const root = resolve(PLUGINS_DIR, id);
  if (!abs.startsWith(root)) return null;
  if (!existsSync(abs) || !statSync(abs).isFile()) return null;
  return abs;
}

/* ---------------- 增删与开关 ---------------- */

export function removePlugin(id) {
  /* 【1.1.92】StudioTwin 是程序登记（不是插件目录文件夹），删文件夹删不掉它；
   * 真想不用就关开关。前端对它也只给「停用」，不给卸载钮。 */
  if (id === STUDIOTWIN_ID) {
    return { ok: false, error: 'StudioTwin 是程序自带的登记（走 MCP），不能卸载；不用就关开关' };
  }
  if (id === BLENDER_ID) {
    return { ok: false, error: 'Blender MCP 是程序自带登记（走 MCP），不能卸载；不用就关开关' };
  }
  const dir = resolve(PLUGINS_DIR, id);
  if (!dir.startsWith(resolve(PLUGINS_DIR)) || !existsSync(dir)) {
    return { ok: false, error: '没这个插件' };
  }
  rmSync(dir, { recursive: true, force: true });
  setEnabled(id, false);
  return { ok: true };
}

/* 【1.1.13x·#785】Sculta MCP（几何/工业零件建模，wrong-nebula/sculta v0.6.0，MIT）
 * 跟 Blender 同口径：程序登记进插件页，启停写 .state/mcp.json 里 sculta 那一项的
 * enabled（mcp.mjs 认 enabled:false 跳过），不另存第二套状态；无项目页、无 Key。
 * 命令走 npx 拉 sculta-mcp（--root 锁沙箱根目录=数据目录下 sculta-sandbox，读写不出沙箱）。
 * Windows 注意：Node 子进程裸 spawn npx 会 ENOENT（只有 npx.cmd），故 Windows 时优先找
 * 本机 Node 旁的 npx-cli.js（node + 绝对路径脚本，allowAnyCommand），找不到才退裸 npx.cmd。 */
export const SCULTA_ID = 'sculta';
export const SCULTA_REPO_URL = 'https://github.com/wrong-nebula/sculta';
export const SCULTA_SERVE_CMD = ['-y', '-p', 'sculta-3d', 'sculta-mcp'];
function scultaSandboxRoot() {
  return join(config.dataDir, 'sculta-sandbox');
}
function scultaRow() {
  const raw = readMcpRaw();
  const list = Array.isArray(raw.servers) ? raw.servers : [];
  return list.find((s) => s && s.id === SCULTA_ID) || null;
}
export function scultaEnabled() {
  const row = scultaRow();
  if (!row) return false;
  return row.enabled !== false;
}
export function scultaStatus() {
  const row = scultaRow();
  return {
    id: SCULTA_ID,
    name: 'Sculta MCP',
    registered: Boolean(row),
    enabled: scultaEnabled(),
    sandboxRoot: scultaSandboxRoot(),
    repoUrl: SCULTA_REPO_URL,
    serveCmd: SCULTA_SERVE_CMD.join(' '),
    sandboxOk: existsSync(scultaSandboxRoot()),
  };
}
function scultaNpxCli() {
  if (process.platform !== 'win32') return '';
  try {
    const nodeDir = dirname(process.execPath);
    const cand = join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    return existsSync(cand) ? cand : '';
  } catch { return ''; }
}
/** mcp.json 里没有 sculta 项时补登记（只补缺、不覆盖已有项）。沙箱目录顺手建好——
 * sculta-mcp 进不去不存在的 --root 会直接退出（实测 ERR: cannot enter --root）。 */
export function ensureScultaRegistered() {
  try { mkdirSync(scultaSandboxRoot(), { recursive: true }); } catch {}
  const raw = readMcpRaw();
  if (!Array.isArray(raw.servers)) raw.servers = [];
  if (raw.enabled !== true) raw.enabled = true;
  if (raw.servers.some((s) => s && s.id === SCULTA_ID)) return true;
  const cli = scultaNpxCli();
  const useNode = Boolean(cli);
  raw.servers.push({
    id: SCULTA_ID,
    command: useNode ? process.execPath : (process.platform === 'win32' ? 'npx.cmd' : 'npx'),
    ...(useNode ? { allowAnyCommand: true } : {}),
    args: useNode
      ? [cli, ...SCULTA_SERVE_CMD, '--root', scultaSandboxRoot()]
      : [...SCULTA_SERVE_CMD, '--root', scultaSandboxRoot()],
    timeoutMs: 120000,
    description: 'Sculta MCP（wrong-nebula/sculta，四工具 eval/inspect/tx/export；几何/工业零件默认走它，根目录锁定数据目录下 sculta-sandbox 沙箱）',
  });
  try { writeMcpRaw(raw); return true; } catch { return false; }
}
/** 插件页开关：写 mcp.json 那一项的 enabled（删字段 = 开）。返回最新状态。 */
export function setScultaEnabled(on) {
  ensureScultaRegistered();
  const raw = readMcpRaw();
  const row = (Array.isArray(raw.servers) ? raw.servers : []).find((s) => s && s.id === SCULTA_ID);
  if (!row) return { ok: false, error: 'Sculta 还没登记进 MCP 配置' };
  if (on) delete row.enabled; else row.enabled = false;
  raw.enabled = true;
  try { writeMcpRaw(raw); } catch (e) { return { ok: false, error: '写不进 MCP 配置：' + String((e && e.message) || e) }; }
  return { ok: true, enabled: scultaEnabled() };
}

export function togglePlugin(id, on) {
  /* 【1.1.92】StudioTwin 走 MCP 配置那套开关（mcp.json 的 enabled 字段），
   * 不走插件目录的 .state/plugins.json——两套各管各的，别混。 */
  if (id === STUDIOTWIN_ID) {
    const r = setStudioTwinEnabled(Boolean(on));
    return r.ok ? { ok: true } : r;
  }
  if (id === BLENDER_ID) {
    const r = setBlenderEnabled(Boolean(on));
    return r.ok ? { ok: true } : r;
  }
  if (id === SCULTA_ID) {
    const r = setScultaEnabled(Boolean(on));
    return r.ok ? { ok: true } : r;
  }
  const all = listPlugins();
  if (!all.some((p) => p.id === id)) return { ok: false, error: '没这个插件' };
  setEnabled(id, Boolean(on));
  return { ok: true };
}

/* ---------------- 导入插件包 ---------------- */

/**
 * 插件包 = 一个 .zip，里面是「一个文件夹一个插件」。
 *
 * 【为什么是 zip 而不是让界面选文件夹】
 * 浏览器给不了「选一个目录、连同里面的图片样式一起拷过来」的能力
 * （webkitdirectory 只能读到文件内容，拿不到相对路径的目录树，还得自己重建）。
 * 所以打包成一个 zip：主人双击解压能看到里面是什么，发给别人也只是发一个文件。
 * 包里可以带 plugin.json + css + 图片，插件目录本来就是这么长的。
 *
 * 【解压用什么】
 * 不引 npm 依赖（zip 流解析要几千行，为一个导入功能不值），直接用系统自带的：
 *   macOS / Linux：unzip（没有就退回 bsdtar，两者都认 zip）
 *   Windows：tar.exe（Win10 1803 起自带，bsdtar，认 zip）
 * 两条路都是「解到临时目录」，解完再校验、再搬 —— 解失败（坏包/非 zip）一律
 * 报「解不开」而不是把半个目录塞进插件列表。
 */

const PLUGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

async function unzipTo(file, dest) {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const opt = { timeout: 30000, maxBuffer: 8 * 1024 * 1024 };
  if (process.platform === 'win32') {
    await run('tar', ['-xf', file, '-C', dest], opt);
    return;
  }
  try {
    await run('unzip', ['-q', '-o', file, '-d', dest], opt);
  } catch {
    await run('tar', ['-xf', file, '-C', dest], opt);
  }
}

/** 在解压结果里找 plugin.json：包里可能直接摊在根上，也可能是「插件名/plugin.json」 */
function findManifestDir(root) {
  if (existsSync(join(root, 'plugin.json'))) return root;
  let names = [];
  try { names = readdirSync(root); } catch { return null; }
  const subs = names.filter((n) => n !== '__MACOSX' && !n.startsWith('.'));
  // 只认带 manifest 的那些；有多个就当第一个（主人一次只该装一个插件）
  for (const n of subs) {
    const d = join(root, n);
    try {
      if (!statSync(d).isDirectory()) continue;
      if (existsSync(join(d, 'plugin.json'))) return d;
    } catch {}
  }
  return null;
}

/**
 * 导入一批插件包。files = [{ name, b64 }]。
 *
 * 回来的每一格都带话：进来了叫什么、覆盖了谁、哪个包没解开为什么 ——
 * 界面照实摆，不合并成一句「导入完成」。
 */
export async function importPlugins(files) {
  const out = { ok: true, added: [], updated: [], failed: [] };
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return { ok: false, error: '没有要导入的包' };

  const tmpRoot = join(config.dataDir, '.state', 'tmp-plugin');
  mkdirSync(tmpRoot, { recursive: true });
  mkdirSync(PLUGINS_DIR, { recursive: true });

  for (const f of list) {
    const label = String((f && f.name) || '插件包');
    const stage = join(tmpRoot, 'pack-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8));
    let buf = null;
    try { buf = Buffer.from(String((f && f.b64) || ''), 'base64'); } catch { buf = null; }
    if (!buf || !buf.length) {
      out.failed.push({ name: label, reason: '这个文件是空的' });
      continue;
    }
    mkdirSync(stage, { recursive: true });
    const zipFile = stage + '.zip';
    try {
      writeFileSync(zipFile, buf);
      await unzipTo(zipFile, stage);
    } catch {
      rmSync(zipFile, { force: true });
      rmSync(stage, { recursive: true, force: true });
      out.failed.push({ name: label, reason: '解不开这个包（要 .zip；.rar / .7z 得先转成 zip）' });
      continue;
    }

    const mdir = findManifestDir(stage);
    if (!mdir) {
      rmSync(zipFile, { force: true });
      rmSync(stage, { recursive: true, force: true });
      out.failed.push({ name: label, reason: '包里没有 plugin.json —— 说明它不是插件包' });
      continue;
    }

    let meta = null;
    try { meta = JSON.parse(readFileSync(join(mdir, 'plugin.json'), 'utf8')); } catch { meta = null; }
    if (!meta || typeof meta !== 'object' || !['theme', 'wallpaper', 'feature'].includes(meta.type)) {
      rmSync(zipFile, { force: true });
      rmSync(stage, { recursive: true, force: true });
      out.failed.push({ name: label, reason: 'plugin.json 里 type 只能是 theme / wallpaper / feature' });
      continue;
    }

    // id：manifest 里的优先，没写就用包里的文件夹名（根上摊开时用包名去掉 .zip）
    const rawId = String(meta.id || (mdir === stage ? label.replace(/\.zip$/i, '') : basename(mdir)) || '').trim();
    const id = rawId.replace(/\s+/g, '-');
    if (!PLUGIN_ID_RE.test(id)) {
      rmSync(zipFile, { force: true });
      rmSync(stage, { recursive: true, force: true });
      out.failed.push({ name: label, reason: '插件 id 只能用字母数字和 . _ -（现在算出来是「' + rawId + '」）' });
      continue;
    }

    const target = resolve(PLUGINS_DIR, id);
    const existed = existsSync(target);
    try {
      if (existed) rmSync(target, { recursive: true, force: true });
      // macOS 打包会塞 __MACOSX / ._xxx 这类垃圾，别跟着搬进插件目录
      cpSync(mdir, target, {
        recursive: true,
        filter: (src) => !/(^|[/\\])__MACOSX([/\\]|$)/.test(src) && !basename(src).startsWith('._'),
      });
    } catch (err) {
      out.failed.push({ name: label, reason: '写不进插件目录：' + String(err?.message ?? err) });
      continue;
    } finally {
      rmSync(zipFile, { force: true });
      rmSync(stage, { recursive: true, force: true });
    }

    // 装进来就是拿来用的：默认直接启用。想关去列表上关一格。
    setEnabled(id, true);
    const row = {
      id,
      name: String(meta.name || id),
      type: meta.type,
      version: String(meta.version || '1.0.0'),
    };
    if (existed) out.updated.push(row); else out.added.push(row);
  }

  if (!out.added.length && !out.updated.length && out.failed.length) {
    return { ...out, ok: false, error: out.failed[0].reason };
  }
  return out;
}

/**
 * 直接从粘贴的代码建一个插件（2026-11-12）。
 *
 * 【为什么要这条】主人：「插件是 js 插件，导入应该做个 dialog，也能粘贴代码」。
 * 之前只有「选 zip / json 文件」一条路 —— 想改个颜色、调一句逻辑，得先在别处
 * 建好文件夹、写 plugin.json、再压成 zip 才能导进来，完全不是写代码的人的习惯。
 *
 * 【收两种，不做第三种】
 *   feature  一段 ES 模块，入口是 index.js，默认导出 function({root, api, toast}){}
 *   theme    一段 CSS，变量就是主题那十来个（--bg / --panel / --accent ...）
 * 壁纸这里不做：它必须有一张真的图，粘贴区放不下（要做也该走「选图片」那条）。
 *
 * 目录名 = id，跟 zip 导入完全同一套存储；重名就是覆盖（返回 updated）。
 */
export function createPluginFromCode(input) {
  const src = input && typeof input === 'object' ? input : {};
  const type = src.type === 'theme' ? 'theme' : 'feature';
  const rawId = String(src.id || '').trim();
  const id = rawId.replace(/\s+/g, '-');
  if (!PLUGIN_ID_RE.test(id)) {
    return { ok: false, error: '插件 id 只能用字母、数字和 . _ -（不要中文和空格），最长 64' };
  }
  const code = String(src.code || '');
  if (!code.trim()) return { ok: false, error: type === 'feature' ? '代码是空的' : '样式是空的' };

  const name = String(src.name || '').trim() || id;
  const description = String(src.description || '').trim();
  const fileName = type === 'feature' ? 'index.js' : 'theme.css';
  const dir = resolve(PLUGINS_DIR, id);
  const existed = existsSync(join(dir, 'plugin.json'));

  try {
    mkdirSync(dir, { recursive: true });
    // 只覆盖自己那两个文件，别的（图标、说明、图片）留着 —— 主人可能手工补过
    writeFileSync(join(dir, fileName), code, 'utf8');
    const meta = { id, type, name, version: '1.0.0', description };
    if (type === 'feature') meta.entry = fileName; else meta.css = fileName;
    writeJson(join(dir, 'plugin.json'), meta);
  } catch (err) {
    return { ok: false, error: '写不进插件目录：' + String(err?.message ?? err) };
  }

  setEnabled(id, true);
  const row = { id, name, type, version: '1.0.0' };
  return {
    ok: true,
    added: existed ? [] : [row],
    updated: existed ? [row] : [],
    plugins: pluginsView(),
    appearance: getAppearance(),
    file: fileName,
  };
}

/** 打开插件目录（Finder / 资源管理器），主人手工放文件用。
 * 服务端是普通 node 进程，没有 electron 的 shell —— 直接调系统命令，三个平台各有各的。 */
export async function openPluginsDir() {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  mkdirSync(PLUGINS_DIR, { recursive: true });
  const bin = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  try { await promisify(execFile)(bin, [PLUGINS_DIR], { timeout: 5000 }); return true; }
  catch { return false; }
}

/* ---------------- 外观设置 ---------------- */

export function getAppearance() {
  const a = readJson(APPEARANCE_FILE, {});
  return {
    // 'graphite' 是内置第一套主题（见 public/ui/appearance.js 的 THEMES）
    themeId: String(a.themeId || 'graphite'),
    wallpaperId: String(a.wallpaperId || ''),
    railCollapsed: a.railCollapsed === true,  // 默认展开（false）
    railOn: a.railOn !== false,               // 默认显示左侧栏
  };
}

export function setAppearance(patch) {
  const cur = readJson(APPEARANCE_FILE, {});
  const next = { ...cur, ...(patch && typeof patch === 'object' ? patch : {}) };
  writeJson(APPEARANCE_FILE, next);
  return getAppearance();
}
