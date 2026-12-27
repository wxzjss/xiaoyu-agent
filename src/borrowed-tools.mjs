/**
 * 借鉴来的工具（2026-11-15）
 *
 * 来源：DeepSeek Harness / WorkBuddy / Claude Code 三家，挑出来重新写过的。
 * 名字一律按小鱼的习惯起中文名，跟「写文件」「读文件」对齐。
 *
 * 这里面每一个都是「实在没法用现有工具凑出来」才做的；
 * 能拿 run_command / write_file 凑的，就别往这儿加。
 */

import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync, readdirSync, renameSync } from 'node:fs';
import { resolve, isAbsolute, join, basename, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.mjs';
/* 【1.1.42 加·看图路径对齐 read_file】read_image 的相对路径原来按 process.cwd() 解析，
 * 跟 read_file 的「按会话工作区」不一致 —— 工作区里的图相对路径直接找不到。 */
import { workspaceFor, currentSessionId, sharedWorkspace } from './workspace.mjs';

const clip = (s, n = 30000) => {
  const t = String(s ?? '');
  if (t.length <= n) return t;
  return t.slice(0, n) + `\n\n…（太长，只给了前 ${n} 字，全文 ${t.length} 字）`;
};

// ══════════════════════════════════════════════════════════
//  一、常驻终端 —— bash-persistent / terminal_* 的合并版
//  一把「开着的 shell」，cd 和环境变量不会每条命令丢一次
// ══════════════════════════════════════════════════════════

const TERMS = new Map(); // id -> { proc, buf, cwd, alive }
let termSeq = 0;

export function killAllTerminals() {
  for (const [, t] of TERMS) {
    try { t.alive = false; t.proc.kill(); } catch {}
  }
  TERMS.clear();
}

function termStart({ cwd, shell } = {}) {
  const id = 'sh' + (++termSeq);
  const isWin = process.platform === 'win32';
  const exe = shell || (isWin ? 'powershell.exe' : 'bash');
  const args = isWin ? ['-NoLogo', '-NoProfile', '-Command', '-'] : [];
  const c = cwd ? (isAbsolute(cwd) ? cwd : resolve(process.cwd(), cwd)) : process.cwd();
  if (!existsSync(c)) throw new Error('目录不存在：' + c);

  const proc = spawn(exe, args, {
    cwd: c,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const t = { id, proc, buf: '', cwd: c, alive: true, shell: exe };
  proc.stdout.on('data', (d) => { t.buf += d.toString('utf8'); });
  proc.stderr.on('data', (d) => { t.buf += d.toString('utf8'); });
  proc.on('exit', (code) => {
    t.alive = false;
    t.buf += `\n[终端已退出，code=${code}]`;
  });
  TERMS.set(id, t);
  return { id, cwd: c, shell: exe };
}

function termSend(id, input) {
  const t = TERMS.get(id);
  if (!t) throw new Error('没有这个终端：' + id + '（可能已经关了，或者重启过）');
  if (!t.alive) throw new Error('终端 ' + id + ' 已经退出了');
  try {
    t.proc.stdin.write(String(input).replace(/\r?\n/g, '\r\n') + '\r\n');
  } catch (e) {
    throw new Error('往终端里写字失败：' + String(e?.message ?? e));
  }
  return true;
}

function termRead(id) {
  const t = TERMS.get(id);
  if (!t) throw new Error('没有这个终端：' + id);
  const out = t.buf;
  t.buf = '';
  return { alive: t.alive, output: out };
}

function termClose(id) {
  const t = TERMS.get(id);
  if (!t) return false;
  try { t.alive = false; t.proc.kill(); } catch {}
  TERMS.delete(id);
  return true;
}

function listTerminals() {
  return [...TERMS.values()].map((t) => ({ id: t.id, cwd: t.cwd, alive: t.alive, shell: t.shell }));
}

// ══════════════════════════════════════════════════════════
//  二、按筛选找文件 —— fs-search
// ══════════════════════════════════════════════════════════

function findFiles({ dir, pattern, ignore, maxResults, maxDepth, withContent }) {
  const start = dir ? (isAbsolute(dir) ? dir : resolve(process.cwd(), dir)) : process.cwd();
  if (!existsSync(start)) throw new Error('目录不存在：' + start);
  const re = pattern ? new RegExp(pattern, 'i') : null;
  const ign = (ignore || ['node_modules', '.git', 'dist', '.cache', 'dump'])
    .map((x) => String(x).toLowerCase());
  const limit = Math.min(Number(maxResults) || 200, 2000);
  const depthLimit = Number.isFinite(Number(maxDepth)) ? Number(maxDepth) : 12;
  const out = [];
  let scanned = 0;

  const walk = (d, depth) => {
    if (out.length >= limit || depth > depthLimit) return;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      const nm = e.name;
      if (ign.includes(nm.toLowerCase())) continue;
      const full = join(d, nm);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      if (!e.isFile()) continue;
      scanned++;
      let hit;
      if (withContent) {
        try {
          const sz = statSync(full).size;
          if (sz > 2 * 1024 * 1024) continue;
          const txt = readFileSync(full, 'utf8');
          hit = re ? re.test(txt) : true;
        } catch { continue; }
      } else {
        hit = re ? (re.test(nm) || re.test(full)) : true;
      }
      if (hit) {
        let size = 0;
        try { size = statSync(full).size; } catch {}
        out.push({ path: full, size });
      }
    }
  };
  walk(start, 0);
  return { start, scanned, found: out, truncated: out.length >= limit };
}

// ══════════════════════════════════════════════════════════
//  三、读图 —— read_image
// ══════════════════════════════════════════════════════════

const IMG_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;

function readImage(path) {
  const raw = String(path == null ? '' : path).trim();
  if (!raw) throw new Error('没给图片路径（path 必填）');
  /* 【1.1.42】相对路径先按会话工作区解析（同 read_file），再退回共享区 / cwd。 */
  let p;
  if (isAbsolute(raw)) p = raw;
  else {
    let base = '';
    try { base = workspaceFor(currentSessionId()); } catch { base = ''; }
    p = resolve(base || process.cwd(), raw);
    try {
      if (!existsSync(p) && existsSync(resolve(sharedWorkspace(), raw))) p = resolve(sharedWorkspace(), raw);
    } catch { /* 共享区不可用就不回退 */ }
  }
  if (!existsSync(p)) throw new Error('图不存在：' + p + '（相对路径按这个会话的工作区找；找不到就写绝对路径）');
  let st;
  try { st = statSync(p); } catch (e) { throw new Error('这个路径读不了：' + p + '（' + String((e && e.message) || e) + '）'); }
  if (st.isDirectory()) throw new Error('这是目录，不是图片：' + p + '（用 list_dir 看里面有哪些文件）');
  if (!IMG_EXT.test(p)) {
    const ext = (p.match(/\.[^.\\/]+$/) || ['(无拓展名)'])[0];
    throw new Error('这不是图片：' + p + '（扩展名 ' + ext + '；read_image 只认 png/jpg/jpeg/gif/webp/bmp。别的文件用 read_file）');
  }
  if (st.size === 0) throw new Error('这张图是 0 字节的空文件：' + p);
  if (st.size > 12 * 1024 * 1024) throw new Error('图太大了（' + (st.size / 1048576).toFixed(1) + 'MB），超过 12MB 上限，先压一下再看');
  const ext = (p.match(IMG_EXT) || [])[1].toLowerCase();
  const mime = 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
  // 不在这儿算 base64 —— tools.mjs 里 read_file 是走 images:[绝对路径] 这条通道直接把图递进去的，
  // 算一遍 44 万字的 dataUrl 纯属白烧 CPU。
  return { path: p, size: st.size, mime };
}

// ══════════════════════════════════════════════════════════
//  【2026-12-20】大图先缩一版再给模型看
//  原因：compact-core 的当轮放行阈值 = CONTEXT_LIMIT×0.5×3.5 字符（131072 时约 22.9 万），
//  1024×1024 PNG 的 base64 五十多万字符，会被 slimImages 落盘成文字，模型就看不见了。
//  这里在 read_image 时就缩成 ≤768px 的 jpeg，让它能进当轮上下文。
// ══════════════════════════════════════════════════════════
let _sharpPromise = null;
function _loadSharp() {
  if (!_sharpPromise) _sharpPromise = import('sharp').then((m) => m.default || m).catch(() => null);
  return _sharpPromise;
}

export async function shrinkImageForContext(path) {
  const p = isAbsolute(path) ? path : resolve(process.cwd(), path);
  if (!existsSync(p)) return null;
  const st = statSync(p);
  const cap = Math.round((Number(process.env.CONTEXT_LIMIT) || 131072) * 0.5 * 3.5);
  if (Math.ceil(st.size * 4 / 3) <= cap) return null;   // 本来就放得下，不缩
  const sharp = await _loadSharp();
  if (!sharp) return null;
  const outDir = join(config.dataDir, '.state', 'images', 'ctx-small');
  mkdirSync(outDir, { recursive: true });
  const stem = basename(p).replace(/\.[^.]+$/, '').replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 40);
  const tries = [[768, 82], [640, 78], [512, 70], [384, 62], [256, 55]];
  for (let i = 0; i < tries.length; i++) {
    const [w, q] = tries[i];
    try {
      const buf = await sharp(p).rotate().resize({ width: w, withoutEnlargement: true }).jpeg({ quality: q }).toBuffer();
      const chars = Math.ceil(buf.length * 4 / 3);
      /* 【1.1.62 修·最后一档也不许超上限】原来最后一档无条件返回，缩完仍超
       * 窗口 50% 的图会被 stripImages 当场落盘成文字、模型一张看不见，
       * 类似「调了看图工具却只收到文字」。现在多一档 256px 兜底，
       * 且最后一档仍超 cap 就返回 null（调用方走原图/落盘说明，不骗模型已给）。 */
      if (chars <= cap * 0.85 || (i === tries.length - 1 && chars <= cap)) {
        const out = join(outDir, stem + '-' + w + '.jpg');
        writeFileSync(out, buf);
        const meta = await sharp(buf).metadata();
        return { path: out, width: meta.width || w, height: meta.height || 0, bytes: buf.length, orig: p };
      }
    } catch { /* 换下一档 */ }
  }
  return null;
}

// ══════════════════════════════════════════════════════════
//  四、目标常驻 —— 一口气干到一半上下文被压掉，目标不该跟着没
// ══════════════════════════════════════════════════════════

const GOAL_FILE = join(config.dataDir, '.state', 'goals.json');

function _readGoals() {
  try { return JSON.parse(readFileSync(GOAL_FILE, 'utf8')); } catch { return {}; }
}
function _writeGoals(o) {
  mkdirSync(dirname(GOAL_FILE), { recursive: true });
  const tmp = GOAL_FILE + '.tmp' + process.pid;
  writeFileSync(tmp, JSON.stringify(o, null, 2), 'utf8');
  renameSync(tmp, GOAL_FILE);
}

/**
 * ══ 【2026-12-03 加·删会话时忘掉它的常驻目标】══
 *
 * `goals.json` 以 sessionId 为键、只增不减（实测 4 键里 2 个死会话）。
 * 这格装的是「一口气干到一半上下文被压掉，目标不该跟着没」的那句话。
 *
 * 危害：id 一旦被复用，新会话**一起手就顶着别人没做完的目标**——
 * 她会主动接着干一件主人早就不记得的事，而且看起来完全合理。
 */
export function forgetGoalSession(sessionId) {
  const sid = String(sessionId || '');
  if (!sid) return false;
  const o = _readGoals();
  if (!o || !Object.prototype.hasOwnProperty.call(o, sid)) return true;
  delete o[sid];
  _writeGoals(o);
  return true;
}

function goalSet(sessionId, text, done) {
  if (!sessionId) throw new Error('没有会话 id，存不了目标');
  const o = _readGoals();
  const cur = o[sessionId] || { history: [] };
  if (text === undefined && done === undefined) return cur;
  if (done === true || done === 'done') {
    if (cur.text) cur.history = [...(cur.history || []), { text: cur.text, at: Date.now(), state: 'done' }];
    cur.text = '';
    cur.done = true;
    cur.updatedAt = Date.now();
  } else if (text) {
    if (cur.text && cur.text !== text) {
      cur.history = [...(cur.history || []), { text: cur.text, at: Date.now(), state: 'replaced' }];
    }
    cur.text = String(text);
    cur.done = false;
    cur.updatedAt = Date.now();
  }
  o[sessionId] = cur;
  _writeGoals(o);
  return cur;
}

// ══════════════════════════════════════════════════════════
//  五、发一组文件 —— 一次发好几个
// ══════════════════════════════════════════════════════════

const MIME_BY_EXT = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json',
  '.csv': 'text/csv', '.html': 'text/html', '.css': 'text/css',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/javascript',
};

function describeForSend(p) {
  const abs = isAbsolute(p) ? p : resolve(process.cwd(), p);
  if (!existsSync(abs)) return { path: abs, ok: false, error: '文件不存在' };
  const st = statSync(abs);
  if (st.isDirectory()) {
    const kids = readdirSync(abs, { withFileTypes: true }).filter((e) => e.isFile());
    return { path: abs, ok: true, size: st.size, dir: true, count: kids.length };
  }
  const ext = (abs.match(/\.[^.\\/]+$/) || [''])[0].toLowerCase();
  return { path: abs, ok: true, size: st.size, mime: MIME_BY_EXT[ext] || 'application/octet-stream' };
}


export {
  termStart, termSend, termRead, termClose, listTerminals,
  findFiles, readImage, goalSet, describeForSend, clip,
};
