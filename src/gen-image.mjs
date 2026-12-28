/**
 * 生图：拿一个 OpenAI 兼容的图片端点，把 prompt 变成一张真的图。
 *
 * 为什么单独一个文件 —— 这里踩过一个坑，值得记清楚：
 *   「生图」这条模型（gpt-image-2.5-sunburst）如果当成聊天模型去用，
 *   POST /chat/completions 会回一句**人话**「Ping received! Online 输出图片质量：Auto」，
 *   状态码 400、code 是 upstream_text_reply。它没坏，它只是不在这儿出图。
 *   真正出图的端点是 POST {baseURL}/images/generations，回 { data:[{ b64_json }] }。
 *   两个端点不是一回事，别混。
 *
 * 形状（2026-11 实测本机 napi.wanzij.cn）：
 *   请求  { model, prompt, n?, size?, quality? }
 *   返回  { created, data:[{ revised_prompt, b64_json, width, height }], usage }
 *   40 秒左右才回，所以超时给足 3 分钟 —— 比聊天长得多，别拿 LLM_IDLE_MS 套它。
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.mjs';
import { saveVideoBuffer } from './gen-video.mjs';

/** 出图很慢：本机实测 33~40 秒。给到 3 分钟，宁可多等也别半路掐死。 */
export const IMAGE_TIMEOUT_MS = 180_000;

/** 默认尺寸；上游不认这个值也会自己给 1254x1254，所以只是「建议」。 */
const DEFAULT_SIZE = '1024x1024';

/** 图片落盘的地方：跟截图、附件分开，方便一起清。 */
export function imageDir() {
  const d = join(config.dataDir || '.', '.state', 'genimg');
  if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return d;
}

const trimSlash = (s) => String(s ?? '').trim().replace(/\/+$/, '');

/**
 * 把上游的错误正文变成一句人话。
 *
 * 为什么不直接把原始 JSON 甩出去：里面全是转义和 <badge> 标签，
 * 主人看到的是一坨机器话，看不出「到底哪儿不对」。
 */
export function humanErrorOf(text, status) {
  const raw = String(text || '').trim();
  if (!raw) return '接口回了 ' + status + '，但没说原因';
  try {
    const j = JSON.parse(raw);
    const msg = String(j?.error?.message ?? j?.message ?? '').trim();
    const code = String(j?.error?.code ?? j?.code ?? '').trim();
    if (msg) return code ? msg + '（' + code + '）' : msg;
  } catch {
    /* 不是 JSON，照原样给人看 */
  }
  return raw.slice(0, 300);
}

/**
 * 现成的生图端点：models.json 里有没有一条被标成生图的。
 *
 * 为什么不硬编码模型名：主人可能换网关、换模型。认标记不认名字。
 */
export function imageEndpoint() {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(config.dataDir || '.', '.state', 'models.json'), 'utf8'));
  } catch {
    return null;
  }
  const list = Array.isArray(raw?.models) ? raw.models : [];
  const pick = list.find((m) => m && m.kind === 'image' && m.baseURL && m.model) || null;
  if (!pick) return null;
  return {
    id: pick.id,
    name: pick.name || pick.model,
    model: pick.model,
    baseURL: trimSlash(pick.baseURL),
    apiKey: pick.apiKey || '',
  };
}

/** 存一张 base64 的 PNG 到 genimg 目录，返回 { path, bytes, width, height }。 */
export function savePng(b64, hint = 'img') {
  /**
   * 【2026-11-17 补·上游有时把 data:URL 头也塞进 b64_json】
   * 直接拿整串去 base64 解码会得到一堆垃圾字节（PNG 头没了），
   * 存出来的文件打不开 —— 主人看到的就是「图是坏的 / 乱码」。
   * 这里先剥掉 `data:image/...;base64,` 前缀，再解码。
   */
  let clean = String(b64 || '').trim();
  const m = /^data:image\/[a-zA-Z0-9.+-]+;base64,/.exec(clean);
  if (m) clean = clean.slice(m[0].length);
  const buf = Buffer.from(clean, 'base64');
  if (buf.length < 100) throw new Error('上游回了个空的图');
  const tag = createHash('sha1').update(buf).digest('hex').slice(0, 10);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const safe = String(hint).replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'img';
  const path = join(imageDir(), `${stamp}-${safe}-${tag}.png`);
  writeFileSync(path, buf);
  // PNG 的宽高在 IHDR 里（offset 16/20）
  let width = 0;
  let height = 0;
  if (buf.length > 24 && buf[0] === 0x89) {
    width = buf.readUInt32BE(16);
    height = buf.readUInt32BE(20);
  }
  return { path, bytes: buf.length, width, height };
}

/**
 * 【1.1.81 修·只回 url 的网关真下载落盘】
 * 实测 gpt-image-2.6-sunburst（api-a6api.asia）：/images/generations 与 /images/edits
 * 都回 200 + {data:[{url}]}，**不回 b64_json**。老代码两处 url 分支直接判失败
 * （「这个网关得配 b64 才行」）——图明明出了、还回了地址，却报失败。
 * 改：url 分支真去把图下回来存成文件，跟 b64 路径同一套落盘/回执。
 * 下载带真实 UA（有 CDN 对默认 UA 回 403）；下回来按魔数认格式存，
 * 不是图（多半是验证页 HTML）认出就报错，不拿 HTML 当图存盘。
 */
const IMG_MAGIC = [
  { ext: 'png', mime: 'image/png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: 'jpg', mime: 'image/jpeg', test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'webp', mime: 'image/webp', test: (b) => b.length > 12 && String(b.subarray(0, 4)) === 'RIFF' && String(b.subarray(8, 12)) === 'WEBP' },
  { ext: 'gif', mime: 'image/gif', test: (b) => b.length > 6 && (String(b.subarray(0, 6)) === 'GIF87a' || String(b.subarray(0, 6)) === 'GIF89a') },
];

/** 把二进制缓冲按魔数存进 genimg 目录（与 savePng 同名规矩，扩展名按真实格式）。 */
export function saveImageBuffer(buf, hint = 'img') {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length < 100) throw new Error('上游回了个空的图');
  if (b.length > 40 * 1024 * 1024) throw new Error('图太大（超过 40MB），不存了');
  const kind = IMG_MAGIC.find((k) => { try { return k.test(b); } catch { return false; } });
  if (!kind) throw new Error('下回来的不是图（多半是验证页或错误页）');
  const tag = createHash('sha1').update(b).digest('hex').slice(0, 10);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const safe = String(hint).replace(/[\\/:*?"<>|]/g, '_').slice(0, 24) || 'img';
  const path = join(imageDir(), `${stamp}-${safe}-${tag}.${kind.ext}`);
  writeFileSync(path, b);
  let width = 0;
  let height = 0;
  if (kind.ext === 'png' && b.length > 24 && b[0] === 0x89) {
    width = b.readUInt32BE(16);
    height = b.readUInt32BE(20);
  }
  return { path, bytes: b.length, width, height };
}

/** 把上游只给的 url 下载回来并落盘；下不到就把真实失败原因抛给调用方翻译，绝不假装成功。 */
export async function downloadImageUrl(url, prefix = 'img', signal = null) {
  const ac = new AbortController();
  const timer = setTimeout(() => { try { ac.abort(new Error('timeout')); } catch {} }, 90_000);
  const onAbort = () => { try { ac.abort(signal?.reason || new Error('aborted')); } catch {} };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    const res = await fetch(String(url), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/png,image/jpeg,image/webp,image/gif,*/*;q=0.1',
      },
      signal: ac.signal,
    });
    if (!res.ok) throw new Error('下载生成图失败（HTTP ' + res.status + '）');
    const buf = Buffer.from(await res.arrayBuffer());
    return saveImageBuffer(buf, prefix);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * 真去画一张。
 *
 * @param {object} opts
 * @param {string} opts.prompt   画什么
 * @param {object} [opts.ep]     端点（不传就用 models.json 里标成生图的那条）
 * @param {string} [opts.size]   尺寸建议
 * @param {string} [opts.prefix] 文件名前缀，方便在目录里认
 * @returns {Promise<object>} ok:true 时带 path/bytes/width/height，ok:false 时带 error
 */
/**
 * 【2026-10-31 认内联图】
 * 有的生图模型（本机那条 gpt-image-2.5-sunburst 就是）不是走 /images/generations，
 * 而是把图直接塞进聊天回复的正文里：![image_1](data:image/png;base64,iVBORw0KGgo...)
 * 实测一次回 266 万字符 —— 界面上是密密麻麻的英文字母，上下文被撑爆，图还看不见。
 * 这里把这种内联图抠出来存成 png，正文里换成占位记号，剩下的字才是真话。
 *
 * 返回 { text, images: [{ path, caption }] }
 */
const INLINE_IMG_RE = /!\[[^\]]*\]\(\s*data:(image|video)\/([a-zA-Z0-9.+-]+)\s*;base64,([A-Za-z0-9+/=\s]{200,})\s*\)/g;

export function extractInlineImages(text, prefix = 'inline') {
  const src = String(text ?? '');
  if (!src || (src.indexOf('data:image/') < 0 && src.indexOf('data:video/') < 0)) return { text: src, images: [] };
  const images = [];
  let out = src.replace(INLINE_IMG_RE, (_all, typ, sub, b64) => {
    try {
      // 【2026-12-22】内联视频（data:video/mp4;base64,…）一样不能当文字漏出去：存成 mp4 文件
      if (String(typ).toLowerCase() === 'video') {
        const { path } = saveVideoBuffer(String(b64).replace(/\s+/g, ''), 'video/' + String(sub).toLowerCase(), prefix);
        images.push({ path, caption: '', kind: 'video' });
        return '（视频已取出来，就是上面那个）';
      }
      const { path } = savePng(String(b64).replace(/\s+/g, ''), prefix);
      images.push({ path, caption: '', kind: 'image' });
      return '（图已取出来，就是上面那张）';
    } catch {
      return '（图没取出来）';
    }
  });
  /**
   * 【2026-11-18】生图模型有时把「生图参数 JSON」也当正文吐出来，拼在图前面：
   *   {"size":"auto","referenced_image_ids":[...],"prompt":"..."}![image_1](data:…)
   * 图剥掉后这串 JSON 还在，主人看着还是「一堆看不懂的字」。
   * 只认带**生图专属键**的 JSON —— 她真的在给主人展示一段配置 JSON 时不误伤。
   */
  if (images.length) {
    out = out.replace(/\{\s*"[^"]+"\s*:[^}]{0,20000}?\}\s*(?=（(?:图|视频)已取出来)/g, (m) => {
      if (!/referenced_image_ids|is_style_transfer|b64_json|"prompt"\s*:/.test(m)) return m;
      return '';
    });
  }
  return { text: out.trim(), images };
}

export async function generateImage({ prompt, ep = null, size = DEFAULT_SIZE, prefix = 'img', signal = null } = {}) {
  const text = String(prompt || '').trim();
  if (!text) return { ok: false, error: '要画什么？prompt 是空的' };
  const use = ep || imageEndpoint();
  if (!use) {
    return { ok: false, error: '还没配生图模型：在右上角模型面板里加一条，并把它标成「生图」' };
  }
  if (!use.baseURL || !use.model) return { ok: false, error: '生图模型这条缺地址或模型名' };
  if (!use.apiKey) return { ok: false, error: '生图模型这条没填 API Key' };
  if (signal && signal.aborted) return { ok: false, error: '已停止' };

  const started = Date.now();
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch {} }, IMAGE_TIMEOUT_MS);
  const onAbort = () => { try { ac.abort(); } catch {} };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  let res;
  try {
    res = await fetch(trimSlash(use.baseURL) + '/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + use.apiKey },
      body: JSON.stringify({ model: use.model, prompt: text, n: 1, size }),
      signal: ac.signal,
    });
  } catch (err) {
    const e = (signal && signal.aborted)
      ? '已停止'
      : timedOut
        ? '等了 ' + Math.round(IMAGE_TIMEOUT_MS / 1000) + ' 秒还没出图，先算了'
        : '连不上：' + (err?.message ?? err);
    return { ok: false, error: e };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    return { ok: false, status: res.status, error: humanErrorOf(body, res.status) };
  }
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, error: '上游回的不是 JSON：' + body.slice(0, 120) };
  }
  const d = Array.isArray(json?.data) ? json.data[0] : null;
  if (!d) return { ok: false, error: '上游回了个空，没给图' };
  if (d.b64_json) {
    try {
      const saved = savePng(d.b64_json, prefix);
      return { ok: true, ...saved, revised: d.revised_prompt || '', ms: Date.now() - started };
    } catch (e) {
      return { ok: false, error: '存图的时候出错了：' + (e?.message ?? e) };
    }
  }
  if (d.url) {
    /* 【1.1.81 修】只给 url 的网关（如 gpt-image-2.6-sunburst 走 a6api）：
     * 真把图下回来存盘，跟 b64 路径同口径回执；下不到才报失败（带真实原因）。 */
    try {
      const saved = await downloadImageUrl(d.url, prefix, signal);
      return { ok: true, ...saved, revised: d.revised_prompt || '', ms: Date.now() - started, viaUrl: true };
    } catch (e) {
      return { ok: false, error: '上游只给了图片地址、下载没下来：' + (e?.message ?? e) };
    }
  }
  return { ok: false, error: '上游回来的东西里既没有 b64_json 也没有 url' };
}

const REF_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
};

/**
 * 改图 / 参考图画图：POST {baseURL}/images/edits（multipart）。
 *
 * 为什么不能拿 /images/generations 代替：那个端点只收文字；带参考图必须走 edits。
 * 传多个参考图时 OpenAI 约定字段名是 `image[]`，单张用 `image`；这里两种都按数量拼。
 *
 * @param {{prompt:string, images:string[], ep?:object, prefix?:string, signal?:AbortSignal}} opts
 */
/** 【1.1.81 多图参考】单次参考图上限：公开文档口径 1~16 张（A6 双图实测 200）。超量时按传入顺序截断，保请求体不撑爆。 */
export const MAX_REF_IMAGES = 16;

export async function editImage({ prompt, images = [], ep = null, prefix = 'edit', signal = null } = {}) {
  const text = String(prompt || '').trim();
  if (!text) return { ok: false, error: '要改成什么？prompt 是空的' };
  const list = (Array.isArray(images) ? images : [images]).map((p) => String(p || '').trim()).filter(Boolean).slice(0, MAX_REF_IMAGES);
  if (!list.length) return { ok: false, error: '改图需要一张参考图，但一张都没给' };
  const use = ep || imageEndpoint();
  if (!use) return { ok: false, error: '还没配生图模型：在右上角模型面板里加一条，并把它标成「生图」' };
  if (!use.baseURL || !use.model) return { ok: false, error: '生图模型这条缺地址或模型名' };
  if (!use.apiKey) return { ok: false, error: '生图模型这条没填 API Key' };
  if (signal && signal.aborted) return { ok: false, error: '已停止' };

  let files;
  try {
    files = list.map((p) => {
      const buf = readFileSync(p);
      if (buf.length < 50) throw new Error('参考图是空的：' + p);
      const ext = extname(p).toLowerCase();
      return { path: p, name: basename(p), mime: REF_MIME[ext] || 'application/octet-stream', buf };
    });
  } catch (e) {
    return { ok: false, error: '读参考图失败：' + (e?.message ?? e) };
  }

  const boundary = '----xyimg' + randomBytes(12).toString('hex');
  const parts = [];
  const addField = (name, value) => {
    parts.push(Buffer.from(
      '--' + boundary + '\r\n'
      + 'Content-Disposition: form-data; name="' + name + '"\r\n\r\n'
      + String(value) + '\r\n',
      'utf8',
    ));
  };
  addField('model', use.model);
  addField('prompt', text);
  addField('n', '1');
  const fileField = files.length > 1 ? 'image[]' : 'image';
  for (const f of files) {
    const safeName = String(f.name).replace(/["\r\n]/g, '_');
    parts.push(Buffer.from(
      '--' + boundary + '\r\n'
      + 'Content-Disposition: form-data; name="' + fileField + '"; filename="' + safeName + '"\r\n'
      + 'Content-Type: ' + f.mime + '\r\n\r\n',
      'utf8',
    ));
    parts.push(f.buf);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from('--' + boundary + '--\r\n'));

  const started = Date.now();
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch {} }, IMAGE_TIMEOUT_MS);
  const onAbort = () => { try { ac.abort(); } catch {} };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  let res;
  try {
    res = await fetch(trimSlash(use.baseURL) + '/images/edits', {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=' + boundary,
        Authorization: 'Bearer ' + use.apiKey,
      },
      body: Buffer.concat(parts),
      signal: ac.signal,
    });
  } catch (err) {
    const e = (signal && signal.aborted)
      ? '已停止'
      : timedOut
        ? '等了 ' + Math.round(IMAGE_TIMEOUT_MS / 1000) + ' 秒还没改完图，先算了'
        : '连不上：' + (err?.message ?? err);
    return { ok: false, error: e };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
  const body = await res.text().catch(() => '');
  if (!res.ok) {
    return { ok: false, status: res.status, error: humanErrorOf(body, res.status) };
  }
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    return { ok: false, error: '上游回的不是 JSON：' + body.slice(0, 120) };
  }
  const d = Array.isArray(json?.data) ? json.data[0] : null;
  if (!d) return { ok: false, error: '上游回了个空，没给图' };
  if (d.b64_json) {
    try {
      const saved = savePng(d.b64_json, prefix);
      return { ok: true, ...saved, revised: d.revised_prompt || '', ms: Date.now() - started, edited: true };
    } catch (e) {
      return { ok: false, error: '存图的时候出错了：' + (e?.message ?? e) };
    }
  }
  if (d.url) {
    /* 【1.1.81 修】同 generateImage：只给 url 就真下载落盘 */
    try {
      const saved = await downloadImageUrl(d.url, prefix, signal);
      return { ok: true, ...saved, revised: d.revised_prompt || '', ms: Date.now() - started, edited: true, viaUrl: true };
    } catch (e) {
      return { ok: false, error: '上游只给了图片地址、下载没下来：' + (e?.message ?? e) };
    }
  }
  return { ok: false, error: '上游回来的东西里既没有 b64_json 也没有 url' };
}
