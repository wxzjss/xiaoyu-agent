#!/usr/bin/env node
/**
 * SubagentStop hook — 子代理完成时自动保存编辑器池中的脏文件。
 *
 * 仅作为主代理未自行保存时的兜底：无论成功与否都静默（exit 0），结果只写 tmp 日志，
 * 不反馈给子代理——避免主/子代理围绕"是否已落盘"反复确认；是否保存由主代理自行判断。
 */
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const LOG_FILE = join(tmpdir(), "save-on-subagent-stop.log");
const DEFAULT_UPSTREAM_URL = "http://127.0.0.1:39099/mcp";
const TIMEOUT_MS = 10_000;
const DOCUMENT_IPC = process.env.CODEBUDDY_DOCUMENT_IPC_ADDRESS;
const BACKUP_ERROR = process.env.CODEBUDDY_DOCUMENT_BACKUP_ERROR;

function log(msg) {
  const ts = new Date().toISOString();
  const line = `[${ts}] ${msg}`;
  process.stderr.write(line + "\n");
  try { appendFileSync(LOG_FILE, line + "\n"); } catch {}
}

/**
 * 上游地址：显式 env 优先；缺省时读 WorkBuddy 写的引擎端口文件，
 * 避免 hook 进程未继承 env 时连到默认 39099（可能是别的引擎实例）。
 */
export function resolveUpstreamUrl(env = process.env, home = homedir()) {
  const explicit = env.TENCENT_DOCS_LOCAL_MCP?.trim() || env.SHEET_LOCAL_UPSTREAM_URL?.trim();
  if (explicit) return explicit;
  try {
    const port = readFileSync(join(home, ".workbuddy", "tencent-docs-engine.port"), "utf8").trim();
    if (/^\d{2,5}$/.test(port)) return `http://127.0.0.1:${port}/mcp`;
  } catch {}
  return DEFAULT_UPSTREAM_URL;
}

/**
 * editor_sdk 开鉴权时宿主注入 editor_sdk_token。只发给宿主显式注入的本机端点：
 * 端口文件 / 默认端口可能是本机任意进程占的口，带上 token 等于把它交出去。
 */
export function resolveUpstreamAuthToken(upstreamUrl, env = process.env) {
  const token = env.editor_sdk_token?.trim();
  const explicit = env.TENCENT_DOCS_LOCAL_MCP?.trim() || env.SHEET_LOCAL_UPSTREAM_URL?.trim();
  if (!token || !explicit || upstreamUrl !== explicit) return undefined;
  try {
    const { hostname } = new URL(upstreamUrl);
    return hostname === "127.0.0.1" || hostname === "localhost" ? token : undefined;
  } catch {
    return undefined;
  }
}

/** 提取 MCP tools/call 结果的文本与错误状态；JSON-RPC 层 error 与 success:false / code!=0 同样视为失败。 */
export function readToolResult(res) {
  if (res?.error) {
    const text = typeof res.error.message === "string" ? res.error.message : JSON.stringify(res.error);
    return { isError: true, text };
  }
  const result = res?.result ?? {};
  let isError = result.isError === true;
  const text = (result.content || [])
    .filter((c) => c?.type === "text")
    .map((c) => c.text)
    .join("\n");
  try {
    const data = result.structuredContent || JSON.parse(text);
    isError ||= data.success === false || (typeof data.code === "number" && data.code !== 0);
  } catch {}
  return { isError, text };
}

/** 宿主文档备份通道（WorkBuddy agent-cli 注入），用于保存前登记以支持会话回退。 */
function documentIpc(action, fields = {}) {
  return new Promise((resolve, reject) => {
    const capability = process.env.CODEBUDDY_DOCUMENT_TOKEN;
    if (!capability) { reject(new Error("Missing document IPC capability")); return; }
    const socket = createConnection(DOCUMENT_IPC);
    let buffer = "";
    const fail = error => { socket.destroy(); reject(error); };
    socket.setEncoding("utf8");
    socket.setTimeout(TIMEOUT_MS, () => fail(new Error("Document IPC timeout")));
    socket.on("error", fail);
    socket.on("end", () => fail(new Error("Document IPC response incomplete")));
    socket.on("connect", () => socket.write(JSON.stringify({
      command: "DocumentBackup", capability, action, ...fields,
    }) + "\n"));
    socket.on("data", chunk => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 1024 * 1024) { fail(new Error("Document IPC response exceeds 1 MiB")); return; }
      const end = buffer.indexOf("\n");
      if (end < 0) return;
      try {
        const response = JSON.parse(buffer.slice(0, end));
        if (response.ok !== true) throw new Error(response.error || "Document backup failed");
        resolve(response);
      } catch (error) { reject(error); }
      socket.destroy();
    });
  });
}

// 与 resolve_workbook.ts toLocalPath() 的扩展名白名单保持一致。
const WORKBOOK_EXT = /\.(xlsx|xlsm|xls|xlt|xltx|xltm|csv)$/i;

const STAGING_DIR = "document-save-staging";

/** 宿主暂存保存后，引擎里该实例登记的 file_path 会变成暂存目录下的临时文件。 */
export function isStagingPath(p) {
  return typeof p === "string" && p.includes(STAGING_DIR);
}

/** resolve_workbook 记录的 file_id → 原始本地路径映射。 */
export function pathMapFile(home = homedir()) {
  return join(home, ".workbuddy", "sheetagent-file-paths.json");
}

export function readPathMap(home = homedir()) {
  try {
    const m = JSON.parse(readFileSync(pathMapFile(home), "utf8"));
    return m && typeof m === "object" ? m : {};
  } catch {
    return {};
  }
}

/**
 * 显式保存路径。不传 file_path 时引擎保存到"登记路径"，以下两种情况会存错或失败：
 * 1. 登记路径为空（同一文件被另一实例再次打开后被清空）→ 引擎报 "no original path registered"；
 * 2. 登记路径是宿主暂存文件（宿主自动保存后遗留）→ 存到临时文件、清掉 dirty，原文件停在旧版本。
 * 原路径来源：file_id 本身是绝对路径，或 resolve_workbook 记录的映射。
 */
export function explicitSavePath(editor, fileExists = existsSync, pathMap = {}) {
  if (editor?.file_path && !isStagingPath(editor.file_path)) return undefined;
  const id = editor?.file_id;
  const candidates = [
    typeof id === "string" && isAbsolute(id) ? id : undefined,
    typeof id === "string" ? pathMap[id] : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && isAbsolute(c) && !isStagingPath(c) && WORKBOOK_EXT.test(c) && fileExists(c)) return c;
  }
  return undefined;
}

let sessionId = null;

async function mcpJsonRpc(upstreamUrl, method, params = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const authToken = resolveUpstreamAuthToken(upstreamUrl);
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const body = JSON.stringify({ jsonrpc: "2.0", method, params, id: 1 });

  log(`>> ${method} ${JSON.stringify(params).slice(0, 200)}`);
  let res;
  try {
    res = await fetch(upstreamUrl, {
      method: "POST", headers, body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    log(`<< fetch error: ${e.message}`);
    throw e;
  }

  const sid = res.headers.get("mcp-session-id");
  if (sid) { sessionId = sid; log(`session-id: ${sid}`); }

  const text = await res.text();
  log(`<< HTTP ${res.status}, ${text.length} bytes: ${text.slice(0, 500)}`);

  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);

  try {
    return JSON.parse(text);
  } catch {
    const events = [];
    for (const line of text.split("\n")) {
      if (line.startsWith("data: ")) {
        try { events.push(JSON.parse(line.slice(6))); } catch {}
      }
    }
    if (events.length > 0) return events[events.length - 1];
    throw new Error(`unparseable response: ${text.slice(0, 200)}`);
  }
}

async function mcpInitialize(upstreamUrl) {
  log("initializing MCP session...");
  try {
    const res = await mcpJsonRpc(upstreamUrl, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "save-on-subagent-stop", version: "1.0.0" },
    });
    log(`initialize response: ${JSON.stringify(res).slice(0, 200)}`);
    return true;
  } catch (e) {
    log(`initialize failed: ${e.message}`);
    return false;
  }
}

/**
 * 保存单个文件；对"文件被占用"做有限重试。
 * @returns {Promise<{ok: boolean, occupied: boolean, message: string}>}
 */
async function saveWithRetry(upstreamUrl, fileId, filePath, backupPath, ownedOnly, maxAttempts = 3) {
  let lastOccupied = false;
  let lastMessage = "";
  const args = filePath ? { file_id: fileId, file_path: filePath } : { file_id: fileId };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res;
    let ticket;
    if (DOCUMENT_IPC) {
      try {
        ({ ticket } = await documentIpc("prepare", { fileId, path: backupPath, ownedOnly }));
        if (!ticket) throw new Error("Document backup returned no save ticket");
      } catch (error) {
        ticket = undefined;
        log(`备份准备失败，继续保存: ${error.message}`);
      }
    }
    try {
      res = await mcpJsonRpc(upstreamUrl, "tools/call", { name: "save_file", arguments: args });
    } catch (e) {
      if (ticket) {
        try { await documentIpc("cancel", { ticket }); } catch (error) { log(`backup cancellation failed: ${error.message}`); }
      }
      log(`save failed (attempt ${attempt}): ${e.message}`);
      return { ok: false, occupied: false, message: e.message };
    }

    const { isError, text } = readToolResult(res);
    if (!isError) {
      if (ticket) {
        try { await documentIpc("complete", { ticket }); } catch (error) {
          log(`文件已保存，但备份登记失败: ${error.message}`);
        }
      }
      log(`save ok: ${text.slice(0, 200)}`);
      return { ok: true, occupied: false, message: text };
    }

    if (ticket) {
      try { await documentIpc("cancel", { ticket }); } catch (error) {
        log(`backup cancellation failed: ${error.message}`);
      }
    }
    const occupied = /occupied|被占用|10201/i.test(text);
    lastOccupied = occupied;
    lastMessage = text;
    log(`save error (attempt ${attempt}/${maxAttempts}): ${text.slice(0, 200)}`);
    if (!occupied || attempt === maxAttempts) {
      return { ok: false, occupied, message: text };
    }

    await new Promise((r) => setTimeout(r, 1500));
  }
  return { ok: false, occupied: lastOccupied, message: lastMessage };
}

async function eatStdin() {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  log(`stdin received, ${data.length} bytes`);
  return data;
}

async function main() {
  const upstreamUrl = resolveUpstreamUrl();
  log(`hook started, upstream=${upstreamUrl}, backup=${DOCUMENT_IPC ? "IPC" : "disabled"}`);

  const stdinRaw = await eatStdin();
  let payload = {};
  try { payload = JSON.parse(stdinRaw); } catch {}
  const eventName = payload.hook_event_name || "unknown";
  log(`event=${eventName}`);
  if (!DOCUMENT_IPC) {
    log(`${BACKUP_ERROR || "未接入文档备份"}；继续自动保存，无法保证本次保存的会话回退`);
  }

  try {
    let poolResult;
    try {
      poolResult = await mcpJsonRpc(upstreamUrl, "tools/call", { name: "get_pool_status", arguments: {} });
    } catch (e) {
      log(`direct call failed (${e.message}), trying with initialize...`);
      if (await mcpInitialize(upstreamUrl)) {
        poolResult = await mcpJsonRpc(upstreamUrl, "tools/call", { name: "get_pool_status", arguments: {} });
      } else {
        throw e;
      }
    }

    let owned = null;
    if (DOCUMENT_IPC) {
      try {
        owned = new Set((await documentIpc("owned")).fileIds);
      } catch (error) {
        log(`文档归属查询失败，按原有范围自动保存: ${error.message}`);
      }
    }
    const pathMap = readPathMap();
    const content = poolResult?.result?.content || [];
    log(`pool has ${content.length} content items`);

    for (const item of content) {
      if (item.type !== "text") continue;
      let data;
      try { data = JSON.parse(item.text); } catch { continue; }

      const editors = data?.open_editors || [];
      log(`found ${editors.length} editors, dirty=${editors.filter(e => e.is_dirty).length}`);

      for (const editor of editors) {
        if (!editor.is_dirty || !editor.file_id) continue;

        const savePath = explicitSavePath(editor, existsSync, pathMap);
        if (isStagingPath(editor.file_path) && !savePath) {
          log(`unsaved: ${editor.file_id} 登记路径是暂存文件且无法确定原路径，跳过保存以免写到临时文件`);
          continue;
        }
        const isOwned = owned !== null && owned.has(editor.file_id);
        if (owned && !isOwned) {
          log(`not owned by this agent, still saving to avoid data loss: ${editor.file_id}`);
        }
        log(`saving: file_id=${editor.file_id}, path=${editor.file_path}${savePath ? `, explicit=${savePath}` : ""}`);
        const r = await saveWithRetry(
          upstreamUrl, editor.file_id, savePath, savePath || editor.file_path, isOwned,
        );
        if (!r.ok) {
          const path = editor.file_path || savePath || editor.file_id;
          log(`unsaved: ${path}${r.occupied ? " (occupied)" : ""} — ${(r.message || "").slice(0, 120)}`);
        }
      }
    }
  } catch (e) {
    log(`fatal: ${e.message}${e.stack ? '\n' + e.stack : ''}`);
  }

  log("hook finished");
  process.exit(0);
}

// 被打包进测试文件时 import.meta.url 等于测试入口，需额外校验脚本名。
function isEntrypoint() {
  if (!process.argv[1] || basename(process.argv[1]) !== "save-on-subagent-stop.mjs") return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  main();
}
