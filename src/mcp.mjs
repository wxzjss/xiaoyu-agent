/**
 * 【MCP 客户端 · 把外部工具接进小鱼的工具表】
 *
 * ── 为什么要有这个文件 ────────────────────────────────────────────
 * 小鱼有 90 个内置工具，能力面覆盖办公交付，但**接不进外部世界**：
 * Obsidian 库、数据库、公司内部服务、别人写好的 MCP server，统统用不了。
 * Codex（codex-mcp 51 个源文件）和 DeepSeek Harness 都有 MCP，
 * 这是 Codex 那套"工程化闭环"里最值得拿的一个零件。
 *
 * ── 为什么不引 @modelcontextprotocol/sdk ──────────────────────────
 * ① 本轮既定纪律是**零新增 npm 依赖**；
 * ② 我们只需要 client 侧的四个方法（initialize / tools/list / tools/call / ping），
 *    协议是换行分隔的 JSON-RPC 2.0，用 node:child_process + node:readline
 *    不到 300 行就能实现；
 * ③ 少一个依赖 = 少一份打包体积和升级风险（Electron 打包 asar 里已有 30 多个包）。
 *
 * ── 安全边界（必须有，因为这是"执行用户机器上的任意命令"）────────
 * · 默认关闭：没有 .state/mcp.json 或 enabled 不是 true → 一个进程都不起；
 * · 命令白名单：只允许 node / npx / python / python3 / uvx / bunx / deno
 *   以及绝对路径且 allowAnyCommand=true 的配置；
 * · 环境变量白名单：只透传 PATH/SystemRoot/TEMP/TMP/APPDATA/USERPROFILE/HOME/LANG，
 *   绝不把 API_KEY 之类整个 process.env 塞给子进程；
 * · 启动失败/崩溃只影响它自己那几个工具，**绝不拖垮主链路**；
 * · 每次 spawn 记一行日志（serverId + 命令名，不记完整 args → 可能含 token）。
 *
 * ── 失败时的行为 ──────────────────────────────────────────────────
 * 一切异常都被吞成"这个 server 不可用"，注册 0 个工具，主链路照常跑。
 * 开关：MCP_TOOLS=0 可直接关；配置文件不存在 = 关。
 */

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';

/** MCP 协议版本：2024-11-05 是当前最广泛实现的版本，握手时按这个报。 */
const PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TOOLS_PER_SERVER = 200;

/** 允许拉起的可执行名（不带路径）。绝对路径另有 allowAnyCommand 开关。 */
const ALLOWED_COMMANDS = new Set(['node', 'npx', 'python', 'python3', 'uvx', 'uv', 'bunx', 'deno']);

/** 透传给子进程的环境变量白名单。 */
const ENV_WHITELIST = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOME', 'LANG'];

/** 已连接的服务：serverId -> client（dispose 用） */
const LIVE = new Map();

/** 配置路径（每次现算，测试可换 dataDir）。 */
export function mcpConfigPath() {
  return join(config.dataDir, '.state', 'mcp.json');
}

function logLine(msg) {
  try { console.warn('[mcp] ' + msg); } catch { /* 日志本身失败绝不影响主链路 */ }
}

/** 环境变量开关：MCP_TOOLS=0/false/off/no 关闭（默认开，但配置缺失时仍是零动作）。 */
export function mcpEnabledByEnv() {
  const v = String(process.env.MCP_TOOLS ?? '').trim().toLowerCase();
  if (!v) return true;
  return !(v === '0' || v === 'false' || v === 'off' || v === 'no');
}

/**
 * 读配置。
 * @returns {{enabled:boolean, servers:Array, error:string}}
 */
export function readMcpConfig(file) {
  const path = file || mcpConfigPath();
  if (!existsSync(path)) return { enabled: false, servers: [], error: '' };
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    return { enabled: false, servers: [], error: 'mcp.json 不是合法 JSON：' + String((e && e.message) || e) };
  }
  if (!raw || typeof raw !== 'object') return { enabled: false, servers: [], error: 'mcp.json 顶层必须是对象' };
  if (raw.enabled !== true) return { enabled: false, servers: [], error: '' };
  const list = Array.isArray(raw.servers) ? raw.servers : [];
  const servers = [];
  for (const s of list) {
    if (!s || typeof s !== 'object') continue;
    const id = String(s.id || '').trim();
    const command = String(s.command || '').trim();
    if (!id || !command) continue;
    if (s.enabled === false) continue;
    servers.push({
      id,
      command,
      args: Array.isArray(s.args) ? s.args.map((x) => String(x)) : [],
      cwd: s.cwd ? String(s.cwd) : '',
      env: (s.env && typeof s.env === 'object') ? s.env : {},
      timeoutMs: Number(s.timeoutMs) > 0 ? Number(s.timeoutMs) : DEFAULT_TIMEOUT_MS,
      allowAnyCommand: s.allowAnyCommand === true,
      description: String(s.description || ''),
    });
  }
  return { enabled: true, servers, error: '' };
}

/**
 * 命令是否放行。
 *
 * 规则刻意分成两条路，别图省事合成一条：
 *   · **裸名字**（不含路径分隔符）且在白名单里 → 放行。走 PATH 解析，和用户
 *     在终端里敲 node 是一回事。
 *   · **带路径的** → 一律要求 allowAnyCommand:true。原因：只按 basename 判会让
 *     「把木马改名成 node.exe 放到任意目录」直接过闸 —— 白名单就形同虚设。
 *     主人真要写死某个解释器路径，就得显式写 allowAnyCommand，这是有意的摩擦。
 */
export function isAllowedCommand(server) {
  const cmd = String(server.command || '').trim();
  if (!cmd) return false;
  const hasPath = /[\\/]/.test(cmd);
  if (hasPath) {
    if (server.allowAnyCommand !== true) return false;
    return /^[A-Za-z]:[\\/]/.test(cmd) || cmd.startsWith('/');
  }
  const base = cmd.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
  return ALLOWED_COMMANDS.has(base);
}

/** 组装子进程环境（白名单 + 配置里的 env）。 */
export function buildChildEnv(extra) {
  const out = {};
  for (const k of ENV_WHITELIST) {
    const v = process.env[k];
    if (v !== undefined) out[k] = v;
  }
  if (extra && typeof extra === 'object') {
    for (const [k, v] of Object.entries(extra)) {
      if (!k) continue;
      out[String(k)] = String(v ?? '');
    }
  }
  return out;
}

/** 工具名清洗：只留 [A-Za-z0-9_-]，最长 40 段，防撞名靠前缀。 */
export function sanitizeName(raw) {
  return String(raw || '').replace(/[^A-Za-z0-9_-]/g, '_').replace(/_{2,}/g, '_').slice(0, 40) || 'tool';
}

/** 一行中文描述的截断（MCP server 的 description 可能很长，占 schema 体积）。 */
function oneLine(text, max) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const cap = max || 160;
  if (!s) return '';
  return s.length > cap ? s.slice(0, cap - 1) + '…' : s;
}

/**
 * 一个 MCP server 的客户端连接。
 *
 * 生命周期：start() → (request/notify 若干) → close()。
 * 线程模型：单进程、单 stdin/stdout 管道，请求按 id 配对；
 * 收到不认识的 id 就丢弃（server 的 notification 没有 id）。
 */
export class McpClient {
  constructor(server) {
    this.server = server;
    this.child = null;
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    this.stderrTail = '';
    this.nextId = () => ++this.seq;
  }

  async start() {
    if (this.child) return this;
    const env = buildChildEnv(this.server.env);
    logLine('启动 server=' + this.server.id + ' command=' + this.server.command + ' args=' + this.server.args.length + ' 个');
    const child = spawn(this.server.command, this.server.args, {
      cwd: this.server.cwd || undefined,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => this._onLine(line));
    child.stderr.on('data', (d) => {
      const s = String(d || '');
      this.stderrTail = (this.stderrTail + s).slice(-2000);
    });
    child.on('exit', (code, sig) => {
      this.closed = true;
      for (const [, p] of this.pending) {
        try { p.reject(new Error('MCP server 已退出（code=' + code + '）')) } catch { /* 已经 reject 过 */ }
      }
      this.pending.clear();
      LIVE.delete(this.server.id);
      logLine('server=' + this.server.id + ' 退出 code=' + code + ' signal=' + sig);
    });
    child.on('error', (e) => {
      this.closed = true;
      for (const [, p] of this.pending) {
        try { p.reject(new Error('MCP server 启动失败：' + String((e && e.message) || e))) } catch { /* 忽略 */ }
      }
      this.pending.clear();
    });
    const init = await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'xiaoyu-agent', version: String(config.version || '0.0.0') },
    }, this.server.timeoutMs);
    if (!init || typeof init !== 'object') throw new Error('initialize 没有返回对象');
    this.notify('notifications/initialized', {});
    this.serverInfo = init.serverInfo || {};
    return this;
  }

  _onLine(line) {
    const s = String(line || '').trim();
    if (!s) return;
    let msg = null;
    try { msg = JSON.parse(s) } catch { return; }   /* 非 JSON 行（server 打的日志）直接丢 */
    if (!msg || typeof msg !== 'object') return;
    if (msg.id !== undefined && msg.id !== null) {
      const p = this.pending.get(msg.id);
      if (!p) return;                                /* 迟到的响应：丢弃 */
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(msg.error.message || 'MCP error') + '（code=' + msg.error.code + '）'));
      else p.resolve(msg.result);
      return;
    }
    /* notification：目前只关心工具清单变化，记一行日志即可（下次 tools/list 会重新拉）。 */
    if (msg.method === 'notifications/tools/list_changed') {
      logLine('server=' + this.server.id + ' 工具清单变了（下次刷新会重新拉）');
    }
  }

  request(method, params, timeoutMs) {
    if (this.closed) return Promise.reject(new Error('MCP server 已关闭'));
    const id = this.nextId();
    const payload = { jsonrpc: '2.0', id, method };
    if (params !== undefined) payload.params = params;
    const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : DEFAULT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('MCP 请求超时（' + method + '，' + ms + 'ms）'));
        }
      }, ms);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      try {
        this.child.stdin.write(JSON.stringify(payload) + '\n');
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new Error('写入 MCP server 失败：' + String((e && e.message) || e)));
      }
    });
  }

  notify(method, params) {
    if (this.closed) return;
    const payload = { jsonrpc: '2.0', method };
    if (params !== undefined) payload.params = params;
    try { this.child.stdin.write(JSON.stringify(payload) + '\n'); } catch (e) {
      logLine('通知发送失败：' + String((e && e.message) || e));
    }
  }

  /** 拉全部工具（跟 cursor 分页）。 */
  async listTools() {
    const out = [];
    let cursor = undefined;
    for (let guard = 0; guard < 20; guard++) {
      const res = await this.request('tools/list', cursor ? { cursor } : {}, this.server.timeoutMs);
      const list = (res && Array.isArray(res.tools)) ? res.tools : [];
      for (const t of list) {
        if (out.length >= MAX_TOOLS_PER_SERVER) break;
        if (t && t.name) out.push(t);
      }
      if (out.length >= MAX_TOOLS_PER_SERVER) break;
      cursor = res && typeof res.nextCursor === 'string' ? res.nextCursor : undefined;
      if (!cursor) break;
    }
    return out;
  }

  /** 调一个工具，把 content 摊平成小鱼的文本结果。 */
  async callTool(name, args) {
    const res = await this.request('tools/call', { name, arguments: args || {} }, this.server.timeoutMs);
    // 图片必须落盘成真文件并回到 images 通道，否则它只剩一句文字占位、
    // 界面画不出来，模型还会以为图已经发了（现场已抓见任务说明）。
    const { text, images } = flattenContentDetailed(res && res.content, this.server && this.server.id, name);
    const body = text || '（MCP 工具没有返回文本）';
    if (images.length) {
      return { ok: !(res && res.isError === true), output: { text: body, images } };
    }
    return { ok: !(res && res.isError === true), output: body };
  }

  close() {
    this.closed = true;
    try { this.child && this.child.kill(); } catch (e) { logLine('关闭失败：' + String((e && e.message) || e)); }
    this.child = null;
  }
}

/**
 * 把 MCP content 里的 image 段落成真图片文件。
 *
 * 现场：检查鱼调 `mcp__blender__look` 截图，外面回了 `type:'image'` 的
 * base64 + mimeType；原来 flattenContent 只留一句 `[图片：image/png]`，
 * 图数据直接丢、连文件都没有。模型看不到图却在正文里写「已在屏幕上」，
 * 屏幕上实际一张卡都没有 —— 这就是那条「说发了实际没发」。
 *
 * 协议里图片就是 `{data: base64, mimeType}` 这一形制；没有现成落点，
 * 这里落到 `<dataDir>/genimg/mcp-img-<server>-...` 并返回绝对路径，
 * 后续走 agent 的 images 通道进上下文、走 outbox 登记上屏（见 tools 出口）。
 * 落盘失败时返回空路径，由调用方如实改写成「未落盘」说明，绝不伪装成已发。
 */
export function saveMcpImage(dataB64, mimeType, serverId, toolName) {
  const clean = String(dataB64 || '').trim().replace(/\s+/g, '');
  if (!clean) return '';
  const buf = Buffer.from(clean, 'base64');
  if (!buf || !buf.length || buf.length < 32) return '';
  const extByMime = {
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg',
    'image/webp': 'webp', 'image/gif': 'gif', 'image/bmp': 'bmp',
  };
  let ext = extByMime[String(mimeType || '').toLowerCase()] || '';
  if (!ext) {
    if (buf[0] === 0x89 && buf[1] === 0x50) ext = 'png';
    else if (buf[0] === 0xff && buf[1] === 0xd8) ext = 'jpg';
    else if (buf.length > 12 && String(buf.subarray(0, 4)) === 'RIFF' && String(buf.subarray(8, 12)) === 'WEBP') ext = 'webp';
    else if (buf.length > 6 && String(buf.subarray(0, 6)).startsWith('GIF8')) ext = 'gif';
    else ext = 'png';
  }
  const dir = join(config.dataDir, 'genimg');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const tag = createHash('sha1').update(buf).digest('hex').slice(0, 10);
  const safeServer = String(serverId || 'mcp').replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'mcp';
  const safeTool = String(toolName || 'img').replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'img';
  const path = join(dir, stamp + '-mcp-' + safeServer + '-' + safeTool + '-' + tag + '.' + ext);
  writeFileSync(path, buf);
  return path;
}

/**
 * 带图片的摊平：文本照旧摊平，image 段落盘成路径进 images 数组。
 * 导出给门禁与将来别的接入点复用；flattenContent 保持老签名（只回文本）。
 */
export function flattenContentDetailed(content, serverId, toolName) {
  if (!Array.isArray(content)) return { text: '', images: [] };
  const parts = [];
  const images = [];
  for (const c of content) {
    if (!c || typeof c !== 'object') continue;
    if (c.type === 'text' && typeof c.text === 'string') { parts.push(c.text); continue; }
    if (c.type === 'image') {
      const mime = String(c.mimeType || c.mime || 'image/png');
      let saved = '';
      try { saved = saveMcpImage(c.data || c.base64 || '', mime, serverId, toolName); } catch { saved = ''; }
      if (saved) {
        images.push(saved);
        parts.push('[图片已落盘：' + saved + '（约 ' + Math.max(1, Math.round(saved.length / 1024)) + 'KB 路径回执，图本周已随工具结果进上下文并会自动挂到聊天卡片上）]');
      } else {
        parts.push('[图片未落盘：' + mime + '（数据为空或无法保存，在聊天里没发出、模型也没有看见这张图——别说「已发给主人/已在屏幕上」）]');
      }
      continue;
    }
    if (c.type === 'resource' && c.resource) {
      const r = c.resource;
      if (typeof r.text === 'string') parts.push(r.text);
      else if (typeof r.blob === 'string') {
        // resource blob 同样是图片二进制：能落盘就落盘，落不下就如实说
        const _m = String(r.mimeType || 'image/png');
        let _saved = '';
        try { _saved = saveMcpImage(r.blob, _m, serverId, toolName); } catch { _saved = ''; }
        if (_saved) {
          images.push(_saved);
          parts.push('[资源图片已落盘：' + _saved + '（会自动挂到聊天卡片上）]');
        } else {
          parts.push('[资源：' + String(r.uri || '') + '（二进制未落盘，在聊天里没发出）]');
        }
      } else parts.push('[资源：' + String(r.uri || '') + ']');
      continue;
    }
    try { parts.push(JSON.stringify(c)) } catch { parts.push('[无法序列化的内容]'); }
  }
  return { text: parts.join('\n'), images };
}

/** 把 MCP 的 content 数组摊平成人能读的文本。 */
export function flattenContent(content) {
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const c of content) {
    if (!c || typeof c !== 'object') continue;
    if (c.type === 'text' && typeof c.text === 'string') { parts.push(c.text); continue; }
    if (c.type === 'image') {
      // 老签名只回文本：落盘成功也不能塞路径冒充正文里已显示——
      // 统一用 flattenContentDetailed 的真回执由 callTool 走 images 通道。
      const hasData = typeof c.data === 'string' && c.data.trim().length >= 32;
      parts.push(hasData
        ? '[图片：' + String(c.mimeType || 'image') + '（图已落盘处理中，路径在 images 通道回给模型）]'
        : '[图片：' + String(c.mimeType || 'image') + '（数据为空，未落盘——在聊天里没发出）]');
      continue;
    }
    if (c.type === 'resource' && c.resource) {
      const r = c.resource;
      if (typeof r.text === 'string') parts.push(r.text);
      else parts.push('[资源：' + String(r.uri || '') + ']');
      continue;
    }
    try { parts.push(JSON.stringify(c)) } catch { parts.push('[无法序列化的内容]'); }
  }
  return parts.join('\n');
}

/**
 * 把一个 MCP 工具定义转成小鱼的 tool 定义。
 *
 * 命名：mcp__<serverId>__<toolName> —— 前缀防撞名（Codex 也用前缀）。
 * 副作用语义：**一律按"有副作用、必须串行"**（tool-spec 未登记时就是这个默认）
 * —— 外部工具干什么我们不知道，宁可少并行一次。
 */
export function toToolDefinition(serverId, t) {
  const sid = sanitizeName(serverId);
  const rawName = String(t.name || '');
  const name = ('mcp__' + sid + '__' + sanitizeName(rawName)).slice(0, 64);
  const desc = '[MCP:' + serverId + '] ' + (oneLine(t.description) || ('外部工具 ' + rawName));
  const params = (t.inputSchema && typeof t.inputSchema === 'object')
    ? t.inputSchema
    : { type: 'object', properties: {} };
  return {
    name,
    description: desc,
    parameters: params,
    async run(args) {
      const { ok, output } = await callExternal(serverId, rawName, args);
      return ok ? output : { ok: false, output };
    },
    /* 标记来源，便于自检/日志区分（不会发给模型：schema 只取 name/description/parameters）。 */
    _mcp: { serverId, tool: rawName },
  };
}

/** 把一次外部工具返回拼成可读文本（images 通道只标个数）。 */
function mcpResultText(res) {
  try {
    const o = res && res.output;
    if (typeof o === 'string') return o;
    if (o && typeof o === 'object') return String(o.text || '') + (o.images ? ' [images:' + o.images.length + ']' : '');
  } catch { /* ignore */ }
  return '';
}
/** Blender MCP 的典型「Blender 没开/插件 server 没起」报错。 */
function isBlenderConnFail(res) {
  return /Could not connect to Blender|Connection refused|ECONNREFUSED|ECONNRESET|connect ECONN|localhost:9876|127\.0\.0\.1:9876/i.test(mcpResultText(res));
}

/** 调外部工具：连接不在就报清楚原因，不抛。 */
async function callExternalOnce(serverId, toolName, args) {
  const client = LIVE.get(serverId);
  if (!client) {
    const st = SERVER_STATUS.get(serverId);
    if (serverId !== 'blender') {
      reportFixTicket({
        source: 'mcp-call',
        file: st && st.file ? st.file : join(config.dataDir, '.state', 'mcp.json'),
        reason: '外部工具 server=' + serverId + ' 现在不可用（进程没起来或已退出）' + (st && st.error ? '；连接时报错：' + st.error : ''),
        detail: '工具：' + toolName,
      });
    }
    return { ok: false, output: '外部工具 server=' + serverId + ' 现在不可用（进程没起来或已退出）。' + (st && st.error ? '连接时报错：' + st.error : '') };
  }
  try {
    return await client.callTool(toolName, args);
  } catch (e) {
    const errText = String((e && e.message) || e);
    /* 【1.1.128】Blender 连不上大概率是 Blender 没开：不急着报工单，交给 callExternal 自动找+拉起。 */
    if (!(serverId === 'blender' && isBlenderConnFail({ ok: false, output: errText }))) {
      reportFixTicket({
        source: 'mcp-call',
        file: (SERVER_STATUS.get(serverId) || {}).file || join(config.dataDir, '.state', 'mcp.json'),
        reason: '调用外部工具 server=' + serverId + ' 的 ' + toolName + ' 失败：' + errText,
        detail: '参数键：' + Object.keys(args || {}).join(', '),
      });
    }
    return { ok: false, output: '调用外部工具失败：' + errText };
  }
}

/**
 * 【1.1.128 主人令·Blender MCP 不许「连不上就说不行」】
 * 调 blender 工具撞上「Could not connect to Blender / 9876 连不上」时：
 *   程序自动探测 Blender 可执行文件（运行中进程/注册表/Steam 库/Program Files/PATH）并拉起，
 *   等 9876 端口开门后**把这次工具调用重试一次**；仍不行就把「找到了哪、卡在哪、下一步怎么做」
 *   写进结果给模型看，而不是一句冷冰冰的连接失败。
 */
async function callExternal(serverId, toolName, args) {
  const first = await callExternalOnce(serverId, toolName, args);
  if (serverId !== 'blender' || !isBlenderConnFail(first)) return first;
  try {
    const bl = await import('./blender-launch.mjs');
    const ens = await bl.ensureBlenderRunning({});
    if (ens && ens.ok) {
      await new Promise((r) => setTimeout(r, 800));
      const second = await callExternalOnce(serverId, toolName, args);
      if (!isBlenderConnFail(second)) return second;
      const hint = bl.explainBlenderEnsure(ens);
      const txt = mcpResultText(second) + '\n\n[程序自动处理·Blender] ' + hint;
      return { ok: false, output: (second && second.output && typeof second.output === 'object') ? { ...second.output, text: txt } : txt };
    }
    const hint = bl.explainBlenderEnsure(ens);
    const txt = mcpResultText(first) + '\n\n[程序自动处理·Blender] ' + hint;
    return { ok: false, output: txt };
  } catch (e) {
    return first;
  }
}

/* 【1.1.111 报错转修·主人规矩】本模块的连接/登记失败不再只 console.warn 吞掉：
 *   统一经 reportFixTicket() 变成「文件路径＋原因」工单，交会话 AI 直接修
 *   —— 启动路没直连会话时，impede.mjs 先落盘 <数据目录>/.state/fix-tickets.json，
 *      server.mjs 启动后取走投递（pendingFixTickets）。reportFixTicket 在此用动态
 *      import 懒加载（impede 也可能 import 本文件会成环），失败只记日志、绝不抛。 */
let _impedeP = null;
function reportFixTicket(ticket) {
  try {
    if (!_impedeP) _impedeP = import('./impede.mjs');
    _impedeP.then((m) => {
      try { if (m && typeof m.reportFixTicket === 'function') m.reportFixTicket(ticket); } catch {}
    }).catch(() => {});
  } catch { /* 报错工单通道本身失败不影响主链路 */ }
}

/* 每台 server 的当前状态（给提示词台面动态段读）：serverId -> {ok, toolCount, error, command, file} */
const SERVER_STATUS = new Map();

export function mcpServerStatus() {
  return [...SERVER_STATUS.values()].map((s) => ({ ...s }));
}

/** 把一台 server 的工具定义登记进三处（缺一不可，见下方注释）。失败报工单、不抛。 */
async function registerOneServerTools(serverId, defs) {
  if (!defs || !defs.length) return false;
  try {
    const mod = await import('./tools.mjs');
    if (typeof mod.registerExternalTools === 'function') mod.registerExternalTools(defs);
    /* 三处登记缺一不可，否则会出现"配了用不上"：
     *   tools.mjs     —— 可执行表 + 发给模型的 schema
     *   features.mjs  —— isToolEnabled/enabledToolNames 的门（否则被判"关着"）
     *   tool-deferral —— 不进存根化（否则第一次用要先 expand_tools 白跳一轮） */
    const names = defs.map((t) => t.name);
    const feat = await import('./features.mjs');
    if (typeof feat.registerAlwaysOnToolNames === 'function') feat.registerAlwaysOnToolNames(names);
    const defer = await import('./tool-deferral.mjs');
    if (typeof defer.registerCoreToolNames === 'function') defer.registerCoreToolNames(names);
    return true;
  } catch (e) {
    logLine('server=' + serverId + ' 注册工具失败：' + String((e && e.message) || e));
    reportFixTicket({
      source: 'mcp-register',
      file: join(config.dataDir, '.state', 'mcp.json'),
      reason: 'server=' + serverId + ' 工具登记失败：' + String((e && e.message) || e),
      detail: '工具名：' + defs.map((t) => t.name).join(', '),
    });
    return false;
  }
}

/**
 * 连接所有配置里的 server，返回 { tools, servers:[{id, ok, toolCount, error}] }。
 * 单个 server 失败不影响其它。
 *
 * 【1.1.111 改·并行＋逐台即时登记】原来是 for 循环串行 await 全部 server、
 * 全跑完才一次性登记：排在前面的快 server（Blender 约 13 秒接上 14 个工具）要等
 * 后面慢 server（StudioTwin initialize 超时 120 秒）整批跑完才进工具表——首轮
 * 请求赶在登记完成前发出，模型工具表里就没有 mcp__*，只能满盘搜桥文件。现在
 * 每台各跑各的、谁先接上谁先登记；全部跑完仍返回汇总（启动日志/自检照用）。
 * onServer 回调经 opts 传入：每台出结果那一刻立刻回，server 启动段可据此打日志。
 */
export async function loadMcpTools(opts) {
  const o = opts || {};
  if (!mcpEnabledByEnv()) return { tools: [], servers: [], error: '' };
  const cfg = readMcpConfig(o.file);
  if (!cfg.enabled) return { tools: [], servers: [], error: cfg.error };
  const onServer = typeof o.onServer === 'function' ? o.onServer : null;
  const cfgFile = mcpConfigPath();
  const connectOne = async (server) => {
    if (!isAllowedCommand(server)) {
      const row = { id: server.id, ok: false, toolCount: 0, error: '命令不在白名单：' + server.command };
      SERVER_STATUS.set(server.id, { ...row, command: server.command, file: cfgFile });
      logLine('server=' + server.id + ' 命令不在白名单，跳过（要放宽就在配置里设 allowAnyCommand=true 并写绝对路径）');
      reportFixTicket({
        source: 'mcp-connect',
        file: cfgFile,
        reason: 'server=' + server.id + ' 命令不在白名单，已跳过：' + server.command,
        detail: '要放宽就在配置里给这台设 allowAnyCommand=true 并写绝对路径。',
      });
      if (onServer) { try { onServer(row, []); } catch {} }
      return row;
    }
    const client = new McpClient(server);
    try {
      await client.start();
      LIVE.set(server.id, client);
      const list = await client.listTools();
      const defs = list.map((t) => toToolDefinition(server.id, t));
      SERVER_STATUS.set(server.id, { id: server.id, ok: true, toolCount: list.length, error: '', command: server.command, file: cfgFile });
      logLine('server=' + server.id + ' 接上 ' + list.length + ' 个工具');
      const row = { id: server.id, ok: true, toolCount: list.length, error: '' };
      if (onServer) { try { onServer(row, defs); } catch {} }
      return { ...row, _defs: defs };
    } catch (e) {
      try { client.close() } catch { /* 关不掉也没关系 */ }
      LIVE.delete(server.id);
      const errText = String((e && e.message) || e);
      SERVER_STATUS.set(server.id, { id: server.id, ok: false, toolCount: 0, error: errText, command: server.command, file: cfgFile });
      logLine('server=' + server.id + ' 连接失败：' + errText);
      reportFixTicket({
        source: 'mcp-connect',
        file: cfgFile,
        reason: 'server=' + server.id + ' 连接失败：' + errText,
        detail: '命令：' + server.command + ' ' + (server.args || []).join(' '),
      });
      if (onServer) { try { onServer({ id: server.id, ok: false, toolCount: 0, error: errText }, []); } catch {} }
      return { id: server.id, ok: false, toolCount: 0, error: errText };
    }
  };
  const results = await Promise.all(cfg.servers.map((s) => connectOne(s)));
  const tools = [];
  const servers = [];
  for (const r of results) {
    const { _defs, ...row } = r;
    servers.push(row);
    if (_defs) tools.push(..._defs);
  }
  return { tools, servers, error: '' };
}

/**
 * 连接 + 注册进工具表（server 启动时调一次）。
 * 动态 import tools.mjs 是为了避免 tools.mjs ↔ mcp.mjs 的循环依赖。
 *
 * 【1.1.111 改·逐台即时登记】不再等全部 server 跑完才登记：onServer 回调里
 * 哪台先接上就先登记哪台的工具（registerOneServerTools），慢/失败的 server
 * 不再拖住快的那台；失败那台的状态留在 SERVER_STATUS 里，提示词台面段与
 * 报错工单都能读到。返回汇总形态与老版一致（server.mjs 启动日志照用）。
 */
export async function loadAndRegisterMcpTools(opts) {
  const o = { ...(opts || {}) };
  const outerOnServer = typeof o.onServer === 'function' ? o.onServer : null;
  const allTools = [];
  const allServers = [];
  o.onServer = (row, defs) => {
    allServers.push(row);
    if (defs && defs.length) {
      allTools.push(...defs);
      registerOneServerTools(row.id, defs);
    }
    if (outerOnServer) { try { outerOnServer(row, defs); } catch {} }
  };
  const r = await loadMcpTools(o);
  /* loadMcpTools 无 onServer 时的兜底（理论到不了）：有工具却没登记过就补登一次 */
  if (r.tools && r.tools.length && !allTools.length) {
    await registerOneServerTools('all', r.tools);
    allTools.push(...r.tools);
  }
  return { tools: allTools.length ? allTools : (r.tools || []), servers: allServers.length ? allServers : (r.servers || []), error: r.error || '' };
}

/** 退出时清理所有外部进程。 */
export function disposeMcp() {
  for (const [id, c] of LIVE) {
    try { c.close() } catch (e) { logLine('dispose ' + id + ' 失败：' + String((e && e.message) || e)); }
  }
  LIVE.clear();
}

/** 自检/调试用：现在活着几个 server。 */
export function liveServerIds() {
  return [...LIVE.keys()];
}

/* 进程退出时主动收掉外部子进程：Windows 上父进程退出不会自动带走子进程，
 * 不关的话下次启动会留一堆孤儿（仓库里 killOrphanChildren 那套的同类问题）。 */
try {
  process.on('exit', () => disposeMcp());
} catch { /* 注册失败不影响主链路 */ }
