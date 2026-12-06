// 本地模型服务的「自动拉起」：模型条目里可以带一份启动配方，服务没开就按配方起。
//
// 【为什么要有这个模块】
// 主人 2026-11-25 原话：「启动小鱼Agent时或者在模型页点【拉一下】与【测连通】时
// 如果没开就自动开，我要的是该改动是通用的而不是仅这一个模型有效」。
// 所以这里不写死任何一家：llama.cpp / ollama / vLLM / LM Studio server /
// text-generation-webui / 自己写的 http 服务，只要在模型条目里配两行就能用。
//
// 【条目字段】models.json 里那条模型加：
//   "launch": {
//     "command": "D:\\llama-cpp\\llama-server.exe",   // 必填，可执行文件或整行命令（见 shell）
//     "args": ["-m", "D:\\models\\x.gguf"],           // 选填，参数数组
//     "cwd": "D:\\llama-cpp",                          // 选填，工作目录
//     "shell": false,                                  // 选填，true = 把 command 当整行交给 shell
//     "readyMs": 180000                                // 选填，最长等多久（默认 180 秒）
//   }
// 地址不是本机的一律拒绝执行 —— 远程服务商那儿我们没有权限也不该动手。

import { spawn } from 'node:child_process';
import net from 'node:net';

/** 正在拉起的那几个（key = 条目 id 或 baseURL），防止并发点两次起两个进程 */
const inflight = new Map();
/** 起过之后缓存一下 pid，方便重复请求时直接探测而不是重启 */
const startedAt = new Map();

/** 这个地址是不是本机。只有本机才允许自动拉起。 */
export function isLocalUrl(u) {
  let host = '';
  try {
    host = new URL(String(u || '')).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0';
}

/** 从 baseURL 里抠出 host + port（连端口用）。 */
function hostPort(baseURL) {
  try {
    const u = new URL(String(baseURL || ''));
    const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port };
  } catch {
    return null;
  }
}

/**
 * 探端口：能连上就说明服务在听（比打 HTTP 快，也不会被 401 之类误导）。
 * 超时给短，1.2 秒，就是要快。
 */
export function probePort(baseURL, timeoutMs = 1200) {
  const hp = hostPort(baseURL);
  if (!hp) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const fin = (v) => { if (!done) { done = true; try { s.destroy(); } catch {} resolve(v); } };
    const s = net.connect({ host: hp.host, port: hp.port });
    const t = setTimeout(() => fin(false), timeoutMs);
    s.once('connect', () => { clearTimeout(t); fin(true); });
    s.once('error', () => { clearTimeout(t); fin(false); });
    s.once('timeout', () => { clearTimeout(t); fin(false); });
  });
}

/** 配方是否可用（有命令、且不是空字符串）。 */
export function hasRecipe(entry) {
  const l = entry && entry.launch;
  if (!l) return false;
  if (typeof l === 'string') return l.trim().length > 0;
  return String(l.command ?? '').trim().length > 0;
}

/**
 * 真正 spawn 一个。返回 { ok, pid, error }。
 * 不吞掉子进程的输出 —— 挂到父进程的 stderr 上一个前缀，出问题能看见。
 */
function spawnRecipe(entry, label) {
  const l = entry.launch;
  const recipe = typeof l === 'string' ? { command: l, shell: true } : l;
  const command = String(recipe.command ?? '').trim();
  const args = Array.isArray(recipe.args) ? recipe.args.map((a) => String(a)) : [];
  const cwd = recipe.cwd ? String(recipe.cwd) : undefined;
  const useShell = recipe.shell === true || args.length === 0;

  let child;
  try {
    child = spawn(command, args, {
      cwd,
      shell: useShell,
      windowsHide: true,
      detached: false,          // 跟着小鱼Agent 一起活；它退出服务也就停了，不留孤儿
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return { ok: false, error: `起不来：${err?.message ?? err}` };
  }

  const tag = `[本地服务·${label}]`;
  let tail = '';
  const keep = (buf) => {
    tail = (tail + String(buf)).slice(-800);
  };
  child.stdout?.on('data', (b) => keep(b));
  child.stderr?.on('data', (b) => keep(b));
  child.on('error', (err) => {
    keep(`spawn error: ${err?.message ?? err}`);
    try { console.error(`${tag} ${err?.message ?? err}`); } catch {}
  });
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      try { console.error(`${tag} 退出了 code=${code}；最后输出：\n${tail}`); } catch {}
    }
    const key = String(entry.id ?? entry.baseURL ?? '');
    if (key) startedAt.delete(key);
  });

  return { ok: true, pid: child.pid };
}

/**
 * 确保某个模型的本地服务在跑。
 *   · 地址不是本机 → 直接返回 { ok:false, skipped:true }（绝不执行远程配方）
 *   · 已经在听 → { ok:true, alreadyUp:true }
 *   · 没听但有配方 → 起，然后等端口通；通 { ok:true, started:true, pid }，
 *                      超时 { ok:false, error:'等太久还没起来', tail }
 *   · 没听也没配方 → { ok:false, noRecipe:true }（调用方自己决定怎么提示）
 *
 * 并发安全：同一个条目同时只会有一次拉起，后到的共享同一个 Promise。
 */
export async function ensureLocalUp(entry, opts = {}) {
  if (!entry) return { ok: false, noRecipe: true };
  const baseURL = String(entry.baseURL || '');
  if (!isLocalUrl(baseURL)) return { ok: false, skipped: true, remote: true };

  const waitMs = Number(opts.waitMs ?? (entry.launch && entry.launch.readyMs) ?? 180_000);
  const pollMs = Number(opts.pollMs ?? 700);
  const label = String(entry.name || entry.model || entry.id || 'local').slice(0, 28);

  // 一进来先探一下，绝大多数情况下服务已经开着，这个分支最快
  if (await probePort(baseURL)) return { ok: true, alreadyUp: true };

  const key = String(entry.id || baseURL);
  if (inflight.has(key)) return await inflight.get(key);

  if (!hasRecipe(entry)) return { ok: false, noRecipe: true };

  const job = (async () => {
    const sp = spawnRecipe(entry, label);
    if (!sp.ok) return { ok: false, error: sp.error };
    startedAt.set(key, Date.now());

    const deadline = Date.now() + waitMs;
    // 先给 800ms 让进程有机会自己报错退出，别一上来就狂探端口
    await new Promise((r) => setTimeout(r, 800));
    while (Date.now() < deadline) {
      if (await probePort(baseURL)) return { ok: true, started: true, pid: sp.pid };
      await new Promise((r) => setTimeout(r, pollMs));
    }
    return {
      ok: false,
      started: true,
      pid: sp.pid,
      error: `等了 ${Math.round(waitMs / 1000)} 秒服务还没起来，检查一下启动命令`,
    };
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

/**
 * 给 server.mjs 启动时用：只拉起「当前选中的那条」本地模型，而且
 * 必须是**配了配方**的 —— 没配方的不吵、不报错，静默跳过。
 * 失败只打一行日志，绝不让主程序起不来。
 */
export async function warmActiveLocal(entry) {
  try {
    if (!entry || !hasRecipe(entry)) return { ok: false, noRecipe: true };
    if (!isLocalUrl(entry.baseURL)) return { ok: false, skipped: true, remote: true };
    const r = await ensureLocalUp(entry, { waitMs: 45_000 });
    if (r.started && r.ok) {
      try { console.log(`[启动] 已自动拉起本地模型服务：${entry.name || entry.model}（pid ${r.pid}）`); } catch {}
    } else if (r.error) {
      try { console.error(`[启动] 本地模型服务没起来：${r.error}`); } catch {}
    }
    return r;
  } catch (err) {
    try { console.error(`[启动] 自动拉起本地服务出错：${err?.message ?? err}`); } catch {}
    return { ok: false, error: String(err?.message ?? err) };
  }
}
