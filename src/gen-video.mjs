/**
 * 生视频：拿一个 OpenAI 兼容的视频端点，把 prompt 变成一段真的视频。
 *
 * 为什么单开一个文件：
 *   视频模型不能走 /chat/completions（中转站会直接 400：「视频模型只能在视频接口调用」），
 *   而且各家网关的「视频生成」不是同一个形状，常见三种：
 *     ① 统一任务格式：POST {base}/video/generations → { id / task_id }，再 GET 轮询；
 *     ② OpenAI 视频格式：POST {base}/videos → video 对象，GET /videos/{id}，/content 下字节；
 *     ③ 有的简易网关直接同步回 { url } 或 { b64_json } / 直接回视频字节。
 *   这里把三种都接住：先试 /video/generations，404/405 就退 /videos；拿到 id 就轮询
 *   （两个查询路径都会试）；拿到 url / b64 / 二进制就落盘。落盘目录跟生图并列，
 *   放 .state/genvideo（mem-gc.mjs 的 KINDS 里有同名条目按「活会话是否引用」回收）。
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';

/** 把上游错误正文变成一句人话（同 gen-image.mjs 的口径，这里留一份避免循环依赖）。 */
function humanErrorOf(text, status) {
  const raw = String(text || '').trim();
  if (!raw) return '接口回了 ' + status + '，但没说原因';
  try {
    const j = JSON.parse(raw);
    const e = j?.error;
    if (typeof e === 'string' && e.trim()) return e.trim();
    const msg = String(e?.message ?? j?.message ?? '').trim();
    const code = String(e?.code ?? j?.code ?? '').trim();
    if (msg) return code ? msg + '（' + code + '）' : msg;
  } catch { /* 不是 JSON，照原样给人看 */ }
  return raw.slice(0, 300);
}

/** 视频比图慢得多：给 15 分钟；轮询间隔 4 秒。 */
export const VIDEO_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 4_000;
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
const trimSlash = (s) => String(s ?? '').trim().replace(/\/+$/, '');

/** 视频落盘的地方：跟截图、生图分开，方便一起清。 */
export function videoDir() {
  const d = join(config.dataDir || '.', '.state', 'genvideo');
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return d;
}

/** 现成的生视频端点：models.json 里有没有一条被标成生视频的。 */
export function videoEndpoint() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(config.dataDir || '.', '.state', 'models.json'), 'utf8'));
  } catch {
    return null;
  }
  const list = Array.isArray(raw?.models) ? raw.models : [];
  const pick = list.find((m) => m && m.kind === 'video' && m.baseURL && m.model) || null;
  if (!pick) return null;
  return {
    id: pick.id,
    name: pick.name || pick.model,
    model: pick.model,
    baseURL: trimSlash(pick.baseURL),
    apiKey: pick.apiKey || '',
  };
}

/** 从字节头/Content-Type 猜容器格式。 */
function sniffVideoExt(buf, mime) {
  const m = String(mime || '').toLowerCase();
  if (m.includes('webm')) return 'webm';
  if (m.includes('quicktime')) return 'mov';
  if (m.includes('matroska')) return 'mkv';
  if (buf.length > 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return 'mp4';
  if (buf.length > 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  if (m.includes('mp4')) return 'mp4';
  return 'mp4';
}

const EXT_MIME = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
};

/**
 * 存一段视频到 genvideo 目录。
 * @param {Buffer|string} data  Buffer 或 base64（可带 data:video/...;base64, 前缀）
 * @returns {{path:string, bytes:number, ext:string, mime:string}}
 */
export function saveVideoBuffer(data, mimeOrHint = 'video/mp4', hint = 'video') {
  let buf;
  if (typeof data === 'string') {
    let clean = data.trim();
    const m = /^data:video\/[a-zA-Z0-9.+-]+;base64,/i.exec(clean);
    if (m) clean = clean.slice(m[0].length);
    clean = clean.replace(/\s+/g, '');
    buf = Buffer.from(clean, 'base64');
  } else {
    buf = Buffer.from(data);
  }
  if (buf.length < 500) throw new Error('上游回了个空的视频');
  if (buf.length > MAX_VIDEO_BYTES) throw new Error('视频太大（超过 300MB），没存');
  const ext = sniffVideoExt(buf, mimeOrHint);
  const tag = createHash('sha1').update(buf).digest('hex').slice(0, 10);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const safe = String(hint).replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'video';
  const path = join(videoDir(), `${stamp}-${safe}-${tag}.${ext}`);
  writeFileSync(path, buf);
  return { path, bytes: buf.length, ext, mime: EXT_MIME[ext] || 'video/mp4' };
}

/** 带超时 + 可被外部 signal 掐断的 fetch；统一回 Buffer。 */
function deadlineSignal(ms, parentSignal) {
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { ac.abort(new Error('timeout')); } catch {}
  }, Math.max(1, ms));
  const onAbort = () => { try { ac.abort(parentSignal.reason || new Error('aborted')); } catch {} };
  if (parentSignal) {
    if (parentSignal.aborted) onAbort();
    else parentSignal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ac.signal,
    timedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onAbort);
    },
  };
}

async function fetchBuf(url, init, ms, parentSignal) {
  const { signal, timedOut, cleanup } = deadlineSignal(ms, parentSignal);
  try {
    const res = await fetch(url, { ...init, signal });
    const ct = res.headers.get('content-type') || '';
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: res.ok, status: res.status, ct, buf };
  } catch (e) {
    return { netErr: e, timedOut: timedOut(), aborted: Boolean(parentSignal && parentSignal.aborted) };
  } finally {
    cleanup();
  }
}

function firstStr(arr) {
  for (const v of arr) {
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

/** 从任意形状的响应 JSON 里抠出任务 id / 状态 / 视频地址 / 报错。 */
function findVideoInfo(j) {
  if (!j || typeof j !== 'object') return { status: '', id: '', url: '', b64: '', err: '' };
  const stRaw = j.status ?? j.state ?? j.task?.status ?? j.output?.status ?? j.result?.status
    ?? j.data?.status ?? j.data?.state ?? '';
  let status = String(stRaw || '').toLowerCase();
  if (['succeeded', 'success', 'completed', 'complete', 'done', 'finished', 'ready'].includes(status)) status = 'done';
  else if (['failed', 'failure', 'error', 'cancelled', 'canceled', 'expired', 'rejected'].includes(status)) status = 'failed';
  const id = firstStr([
    j.id, j.task_id, j.taskId, j.video_id,
    j.data?.id, j.data?.task_id, j.data?.taskId,
    j.task?.id, j.result?.id, j.result?.task_id,
  ]);
  const url = firstStr([
    j.video_url, j.url, j.output_url,
    j.output?.video_url, j.output?.url,
    j.content?.video_url, j.content?.url,
    j.result?.video_url, j.result?.url, j.result?.output_url,
    j.video?.url,
    j.data?.video_url, j.data?.url,
    Array.isArray(j.data) ? j.data[0]?.video_url : '',
    Array.isArray(j.data) ? j.data[0]?.url : '',
    Array.isArray(j.videos) ? j.videos[0]?.url : '',
  ]);
  const b64 = firstStr([
    j.b64_json, j.video_base64, j.b64,
    j.output?.b64_json, j.result?.b64_json,
    j.data?.b64_json,
    Array.isArray(j.data) ? j.data[0]?.b64_json : '',
  ]);
  let err = '';
  if (j.error) err = typeof j.error === 'string' ? j.error : String(j.error.message || j.error.code || JSON.stringify(j.error));
  else if (status === 'failed') err = String(j.message || j.msg || j.fail_reason || '');
  return { status, id, url, b64, err };
}

/** 把一条 url / b64 结果真正落成文件。 */
async function materialize(info, use, deadline, parentSignal) {
  if (info.b64) {
    try {
      const saved = saveVideoBuffer(info.b64, info.mime || 'video/mp4', 'video');
      return { ok: true, video: saved };
    } catch (e) {
      return { ok: false, error: '存视频的时候出错了：' + (e?.message ?? e) };
    }
  }
  const url = String(info.url || '').trim();
  if (!url) return { ok: false, error: '上游没给视频地址' };
  if (/^data:video\//i.test(url)) {
    try {
      const saved = saveVideoBuffer(url, 'video/mp4', 'video');
      return { ok: true, video: saved };
    } catch (e) {
      return { ok: false, error: '存视频的时候出错了：' + (e?.message ?? e) };
    }
  }
  let abs = url;
  try { abs = new URL(url, use.baseURL).toString(); } catch {}
  let sameOrigin = false;
  try { sameOrigin = new URL(abs).origin === new URL(use.baseURL).origin; } catch {}
  const left = Math.max(1, deadline - Date.now());
  const r = await fetchBuf(abs, {
    method: 'GET',
    headers: sameOrigin && use.apiKey ? { Authorization: 'Bearer ' + use.apiKey } : {},
  }, Math.min(left, 180_000), parentSignal);
  if (r.aborted) return { ok: false, error: '已停止' };
  if (r.netErr) return { ok: false, error: r.timedOut ? '下载视频超时' : ('下载视频失败：' + (r.netErr.message || r.netErr)) };
  if (!r.ok) return { ok: false, error: '下载视频失败：HTTP ' + r.status };
  try {
    const saved = saveVideoBuffer(r.buf, r.ct, 'video');
    return { ok: true, video: saved };
  } catch (e) {
    return { ok: false, error: '存视频的时候出错了：' + (e?.message ?? e) };
  }
}

/** 提交任务：先 /video/generations，404/405 退 /videos。 */
async function submitTask(use, prompt, deadline, parentSignal) {
  const base = trimSlash(use.baseURL);
  let lastErr = '';
  for (const apiPath of ['/video/generations', '/videos']) {
    const left = deadline - Date.now();
    if (left <= 0) return { ok: false, error: '等了太久，先算了' };
    const r = await fetchBuf(base + apiPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + use.apiKey },
      body: JSON.stringify({ model: use.model, prompt }),
    }, Math.min(left, 90_000), parentSignal);
    if (r.aborted) return { ok: false, error: '已停止' };
    if (r.netErr) {
      lastErr = r.timedOut ? '提交视频任务超时' : ('连不上：' + (r.netErr?.message ?? r.netErr));
      continue;
    }
    const text = r.buf.toString('utf8');
    if (r.status === 404 || r.status === 405 || r.status === 501) {
      lastErr = '接口 ' + apiPath + ' 不存在（HTTP ' + r.status + '）';
      continue;
    }
    if (!r.ok) {
      return { ok: false, status: r.status, error: humanErrorOf(text, r.status) };
    }
    if (/^video\//i.test(r.ct) || /octet-stream/i.test(r.ct)) {
      try {
        const saved = saveVideoBuffer(r.buf, r.ct, 'video');
        return { ok: true, done: true, video: saved };
      } catch (e) {
        return { ok: false, error: '存视频的时候出错了：' + (e?.message ?? e) };
      }
    }
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      return { ok: false, error: '上游回的不是 JSON：' + text.slice(0, 120) };
    }
    const info = findVideoInfo(j);
    if (info.status === 'failed') {
      return { ok: false, error: '视频生成失败：' + (info.err || humanErrorOf(text, r.status)) };
    }
    if (info.url || info.b64) {
      const got = await materialize(info, use, deadline, parentSignal);
      return got.ok ? { ok: true, done: true, video: got.video } : got;
    }
    if (info.id) {
      return { ok: true, done: false, api: apiPath === '/videos' ? 'videos' : 'video', taskId: info.id };
    }
    return { ok: false, error: '上游回了 200，但没给任务 id 或视频地址：' + text.slice(0, 160) };
  }
  return { ok: false, error: lastErr || '这个地址没有可用的视频生成接口（试过 /video/generations 和 /videos）' };
}

/** 轮询直到拿到结果 / 失败 / 超时。 */
async function pollTask(use, task, deadline, parentSignal, started) {
  const base = trimSlash(use.baseURL);
  const enc = encodeURIComponent(task.taskId);
  const paths = task.api === 'videos'
    ? [`/videos/${enc}`, `/video/generations/${enc}`]
    : [`/video/generations/${enc}`, `/videos/${enc}`];
  let saw404Since = 0;
  for (;;) {
    if (parentSignal && parentSignal.aborted) return { ok: false, error: '已停止' };
    if (Date.now() >= deadline) {
      return {
        ok: false,
        error: '等了 ' + Math.round((Date.now() - started) / 60000) + ' 分钟还没生成完（任务 id: ' + task.taskId + '）；它可能还在后台跑，稍后再试',
      };
    }
    let got = null;
    let anyAlive = false;
    for (const p of paths) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const r = await fetchBuf(base + p, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + use.apiKey },
      }, Math.min(left, 60_000), parentSignal);
      if (r.aborted) return { ok: false, error: '已停止' };
      if (r.netErr) continue;
      if (r.status === 404 || r.status === 405) continue;
      anyAlive = true;
      const text = r.buf.toString('utf8');
      if (!r.ok) {
        if (r.status >= 500 || r.status === 429) { got = { retry: true }; break; }
        return { ok: false, status: r.status, error: humanErrorOf(text, r.status) };
      }
      try {
        got = { info: findVideoInfo(JSON.parse(text)) };
      } catch {
        got = { retry: true };
      }
      break;
    }
    if (!anyAlive) {
      if (!saw404Since) saw404Since = Date.now();
      if (Date.now() - saw404Since > 30_000) {
        return { ok: false, error: '任务提交成功了，但两个查询地址都 404 —— 这个网关的轮询路径可能不一样（任务 id: ' + task.taskId + '）' };
      }
    } else {
      saw404Since = 0;
    }
    if (got && got.info) {
      const info = got.info;
      if (info.status === 'failed') {
        return { ok: false, error: '视频生成失败：' + (info.err || '上游报错') };
      }
      if (info.url || info.b64) {
        const fin = await materialize(info, use, deadline, parentSignal);
        return fin.ok ? { ok: true, done: true, video: fin.video } : fin;
      }
      if (info.status === 'done') {
        for (const cp of [`/videos/${enc}/content`, `/video/generations/${enc}/content`]) {
          const left = deadline - Date.now();
          if (left <= 0) break;
          const r = await fetchBuf(base + cp, {
            method: 'GET',
            headers: { Authorization: 'Bearer ' + use.apiKey },
          }, Math.min(left, 180_000), parentSignal);
          if (r.aborted) return { ok: false, error: '已停止' };
          if (r.netErr || !r.ok) continue;
          if (r.buf.length > 500 && !/json|text/i.test(r.ct)) {
            try {
              const saved = saveVideoBuffer(r.buf, r.ct, 'video');
              return { ok: true, done: true, video: saved };
            } catch (e) {
              return { ok: false, error: '存视频的时候出错了：' + (e?.message ?? e) };
            }
          }
        }
        return { ok: false, error: '任务显示完成了，但上游没给视频地址或文件（任务 id: ' + task.taskId + '）' };
      }
    }
    const wait = Math.min(POLL_MS, Math.max(0, deadline - Date.now()));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
}

/**
 * 真去生成一段视频。
 * @param {{prompt:string, ep?:object, prefix?:string, signal?:AbortSignal, timeoutMs?:number}} opts
 * @returns {Promise<{ok:boolean, path?:string, bytes?:number, ext?:string, mime?:string, ms?:number, error?:string}>}
 */
export async function generateVideo({ prompt, ep = null, prefix = 'video', signal = null, timeoutMs = VIDEO_TIMEOUT_MS } = {}) {
  const text = String(prompt || '').trim();
  if (!text) return { ok: false, error: '要生成什么视频？prompt 是空的' };
  const use = ep || videoEndpoint();
  if (!use) return { ok: false, error: '还没配生视频模型：在右上角模型面板里加一条，并把它标成「生视频」' };
  if (!use.baseURL || !use.model) return { ok: false, error: '生视频模型这条缺地址或模型名' };
  if (!use.apiKey) return { ok: false, error: '生视频模型这条没填 API Key' };
  if (signal && signal.aborted) return { ok: false, error: '已停止' };
  const started = Date.now();
  const deadline = started + (Number(timeoutMs) > 0 ? Number(timeoutMs) : VIDEO_TIMEOUT_MS);
  const sub = await submitTask(use, text, deadline, signal);
  if (!sub.ok) return { ok: false, error: sub.error };
  let fin = sub;
  if (!sub.done) fin = await pollTask(use, sub, deadline, signal, started);
  if (!fin.ok) return { ok: false, error: fin.error };
  // 用 prefix 重命名？不必要，hint 只影响文件名可读性；先落盘后保留原文件名。
  return { ok: true, ...fin.video, ms: Date.now() - started };
}
