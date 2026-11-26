/**
 * 【2026-11-26 新建·分层项目指令（AGENTS.md / AGENTS.override.md / CLAUDE.md）】
 *
 * 模块职责：把主人写在工作区里的约定文件，按「外层 → 内层」顺序拼成一段可拼进上下文的文本。
 * 蓝本是 Codex 的 core/src/agents_md.rs（655 行），这里裁到「只干活、不抛错」的规模。
 *
 * 为什么不放进现有文件：agent.mjs 已经 22 万字节，再塞「找文件 + 读盘 + 缓存 + 预算」只会更难改；
 * 这段是纯 I/O + 纯字符串拼接，跟「她怎么说话」无关，单独成文件才能被 check-project-docs.mjs
 * 直接 import 断言（不启服务、不碰 .state）。
 *
 * 抄 Codex 的：project root→cwd 逐层顺序拼接（外先内后）；AGENTS.override.md 优先于 AGENTS.md；
 * project_doc_max_bytes 字节预算 + 截断必须留注记；项目「不可信」时整段不注入。
 *
 * 故意不一样的两处：
 *   1) 同名文件只取一份（内层覆盖外层）。Codex 三层全拼接，可小鱼的三层里会话目录常常是
 *      共享区的拷贝 —— 同一份 AGENTS.md 注入两遍会吃掉一半预算，模型还会以为主人写了
 *      两套约定。计划书 §P0-2 定的就是「内层覆盖外层」。
 *   2) 不递归搜索，只认三个固定文件名。工作区 dump/logs 里随手一个 AGENTS.md 被递归捡进来，
 *      她就会去读一堆无关说明；代价是约定文件必须放工作区根部（计划书 §P0-2「风险」已记）。
 *
 * 开关（环境变量，全部默认「开」，不配就是零负担）：
 *   · PROJECT_DOCS=0|false|off|no  → projectDocsBlock() 直接返回 ''（零注入）
 *   · PROJECT_DOC_MAX_BYTES        → 总字节预算，默认 16384（Codex 同款语义）
 *   · PROJECT_DOCS_CACHE_MS        → 缓存 TTL，默认 5000ms
 *   · PROJECT_DOCS_MAX_FILE_BYTES  → 单文件上限，默认 262144（256KB）
 *   · PROJECT_DOCS_UNTRUSTED       → 分号分隔的目录，其下的根整层跳过（小鱼还没有 trust store，
 *                                    Codex 的 is_untrusted 先这么落）
 *
 * 失败时的行为：一律「不影响主链路」——读盘失败 / 非法 UTF-8 / 超大文件 / 预算耗尽 / 缓存脏了 /
 * workspace 模块加载失败，全部降级成「跳过这个文件」或空串，绝不 throw；空串还保证「没配置时前缀零变化」。
 */
import { readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';

/** 段头固定标题。接线方和门禁都认这个常量，别在别处写第二份 */
export const PROJECT_DOCS_TITLE = '【项目说明（主人写在工作区里的约定）】';
/** 默认总字节预算：对齐 Codex project_doc_max_bytes，16384 字节约 8k 汉字 */
export const DEFAULT_MAX_BYTES = 16384;
/** 单文件上限 256KB：真在里面写 1MB 的说明不是约定，是日志，读到就是误认 */
export const DEFAULT_MAX_FILE_BYTES = 256 * 1024;
/** 缓存 TTL：一轮里很可能调 2~3 次，5 秒够省掉重复 stat */
export const DEFAULT_CACHE_MS = 5000;
/** 缓存上限：同时开 8 个会话也就 8 条根组合，再多说明有人在乱传 roots */
const CACHE_MAX_ENTRIES = 8;

/** 每个根只认这三个文件名，数组顺序 = 同层优先级（照 Codex candidate_filenames()） */
const CANDIDATES = Object.freeze([
  { name: 'AGENTS.override.md', kind: 'OVERRIDE' },
  { name: 'AGENTS.md', kind: 'AGENTS' },
  { name: 'CLAUDE.md', kind: 'CLAUDE' },
]);

const IS_WIN = process.platform === 'win32';

/** 环境变量每次调用现读，门禁里改 process.env 才能立刻生效 */
function envRaw(name) { return String(process.env[name] ?? '').trim(); }
function envNum(name, fallback) {
  const raw = envRaw(name);
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/** 关掉用的写法：0/false/off/no。没配 = 开 */
function envOff(name) { return ['0', 'false', 'off', 'no'].includes(envRaw(name).toLowerCase()); }

function maxBytesFromEnv() { return envNum('PROJECT_DOC_MAX_BYTES', DEFAULT_MAX_BYTES); }
function maxFileBytesFromEnv() { return envNum('PROJECT_DOCS_MAX_FILE_BYTES', DEFAULT_MAX_FILE_BYTES); }
function cacheTtlFromEnv() { return envNum('PROJECT_DOCS_CACHE_MS', DEFAULT_CACHE_MS); }

/** 路径比较键：Windows 大小写不敏感，别的平台别乱折叠 */
function keyOf(p) { const abs = resolve(p); return IS_WIN ? abs.toLowerCase() : abs; }

/**
 * 探测一个候选文件。不存在是**预期**（每层每轮都要探 3 个），ENOENT 静默；
 * 别的错误（EACCES/EPERM）必须喊一声 —— 仓库不变量④：空 catch 不许静默吞。
 */
function statFile(p) {
  try {
    const st = statSync(p);
    return st.isFile() ? st : null;
  } catch (e) {
    if (e?.code !== 'ENOENT') {
      console.warn('[project-docs] stat 失败，按不存在处理：' + p + '（' + (e?.message || e) + '）');
    }
    return null;
  }
}

/**
 * 收敛成「真实存在、去重后、保持外→内顺序」的目录列表。不存在就丢：
 * 打包后 config.root 指向 app.asar（里面本来没有 AGENTS.md），会话目录也可能还没建 ——
 * 这些都不该让整段失效，只是这一层没内容。
 */
function normalizeRoots(roots) {
  if (!Array.isArray(roots)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of roots) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    let dir;
    try { dir = resolve(s); } catch (e) { console.warn('[project-docs] 根路径不可解析，跳过：' + s + '（' + (e?.message || e) + '）'); continue; }
    const key = keyOf(dir);
    if (seen.has(key)) continue;
    let st;
    try { st = statSync(dir); } catch (e) { if (e?.code !== 'ENOENT') console.warn('[project-docs] 根目录 stat 失败，按不存在处理：' + dir + '（' + (e?.message || e) + '）'); st = null; }
    if (!st || !st.isDirectory()) continue;
    seen.add(key);
    out.push({ dir, key });
  }
  return out;
}

/** 同层选一份：第一个存在的候选胜出（override > AGENTS > CLAUDE），不看内容 */
function pickInRoot(dir) {
  for (const cand of CANDIDATES) {
    const path = join(dir, cand.name);
    const st = statFile(path);
    if (!st) continue;
    return { path, name: cand.name, kind: cand.kind, size: st.size, mtimeMs: st.mtimeMs };
  }
  return null;
}

/** 这个根是否整个落在「不可信目录」里（Codex: is_untrusted → 整段不读） */
function isBlocked(rootKey, blocked) {
  return blocked.some((b) => rootKey === b.key || rootKey.startsWith(b.key + sep));
}

function untrustedDirsFromEnv() {
  // Windows 路径里可能有空格和中文，但不会有分号；顺带认全角分号，主人手填不踩坑
  return String(process.env.PROJECT_DOCS_UNTRUSTED ?? '').split(/[;；]/).map((s) => s.trim()).filter(Boolean);
}

/**
 * 段头里的「来源」：取最外层根当基准 —— 小鱼三层是嵌套的（仓库根 ⊃ 共享区 ⊃ 会话目录），
 * 内层显示成 sandbox/sessions/<sid>/AGENTS.md，模型一眼知道哪个更具体；
 * 打包版仓库根在别的盘上，前缀对不上就退回文件名。
 */
function labelFor(list, absPath) {
  for (const r of list) {
    const rel = relative(r.dir, absPath);
    if (rel && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)) {
      return rel.split(sep).join('/');
    }
  }
  return basename(absPath);
}

/** 按字节截断且不切坏 UTF-8（中文 3 字节，硬切必出「�」，模型会当成文件坏了） */
function cutUtf8(buf, take) {
  let end = Math.min(take, buf.length);
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString('utf8');
}

function section(rel, body) { return '## ' + rel + '\n' + body; }

/**
 * 发现并拼接项目说明。纯探测接口：roots/maxBytes 显式给出时不读全局状态、不写盘，
 * 便于门禁直接 import 断言。**永不 throw**（失败只是少几段说明）。
 *
 * @param {object} [opts]
 * @param {string[]} [opts.roots]          从外到内的目录；不传 = 空（本函数不现算）
 * @param {number} [opts.maxBytes]         总预算；不传 = PROJECT_DOC_MAX_BYTES（16384）
 * @param {string[]} [opts.untrustedRoots] 不可信目录；不传 = PROJECT_DOCS_UNTRUSTED
 * @param {boolean} [opts.trusted=true]    传 false = 整段不注入（Codex 的 untrusted 语义）
 * @returns {{files:Array, text:string, bytes:number, totalBytes:number, truncated:boolean, skipped:string[]}}
 *   files[i] = {path,kind,bytes,order,rel,fullBytes}；bytes=实际注入正文字节数，
 *   totalBytes=找到的全部正文字节数（差就是被截掉的部分）
 */
export function discoverProjectDocs({ roots, maxBytes, untrustedRoots, trusted = true } = {}) {
  const out = { files: [], text: '', bytes: 0, totalBytes: 0, truncated: false, skipped: [] };
  try {
    const list = normalizeRoots(roots);
    if (!list.length) return out;
    if (trusted === false) {
      out.skipped.push('跳过全部：调用方把项目标为不可信（untrusted）');
      return out;
    }

    let budget = maxBytesFromEnv();
    if (maxBytes !== undefined) {
      const n = Number(maxBytes);
      budget = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
    if (budget <= 0) {
      out.skipped.push('跳过全部：预算 <= 0（PROJECT_DOC_MAX_BYTES 或 maxBytes）');
      return out;
    }
    const maxFile = maxFileBytesFromEnv();
    const blocked = normalizeRoots(untrustedRoots === undefined ? untrustedDirsFromEnv() : untrustedRoots);

    /* 第一步：每层选一份（同层 override 优先）。先选后过滤，取舍才确定：不会因为某个文件
     * 坏了就悄悄改用下一优先级 —— 主人调完不生效时必须能看见「谁被跳过、为什么」。 */
    const picked = [];
    list.forEach((r, idx) => {
      if (isBlocked(r.key, blocked)) {
        out.skipped.push('跳过 ' + r.dir + '：这一层整个被标为不可信');
        return;
      }
      const hit = pickInRoot(r.dir);
      if (hit) picked.push({ ...hit, rootIndex: idx });
    });

    /* 第二步：**跨层不做同名覆盖**，全部按外→内拼接。
     *
     * 【2026-11-26 修·reviewer-b R1-05】第一版按文件名去重（内层 AGENTS.md 覆盖外层），
     * 那是我把 Codex 的语义记错了：Codex 的 override 只作用于**同一目录**的 AGENTS.md，
     * 目录之间是**整链拼接**（agents_md.rs 头注释第 15-17 行：「Collect every AGENTS.md
     * found from the project root down to the current working directory and concatenate
     * their contents in that order」）。按文件名去重会让仓库根那条总约定被工作区里
     * 一个同名文件整份吃掉 —— 越具体越该"补充"而不是"取代"。
     *
     * 同目录内的优先级（override > AGENTS > CLAUDE）已经在 pickInRoot 里决定了，这里不再动。 */
    const ordered = picked.slice().sort((a, b) => a.rootIndex - b.rootIndex);

    /* 第三步：真正读字节，顺序 = 外 → 内 */
    const entries = [];
    for (const p of ordered) {
      if (p.size > maxFile) {
        out.skipped.push('跳过 ' + p.path + '：' + p.size + ' 字节超过单文件上限 ' + maxFile + ' 字节');
        continue;
      }
      let buf;
      try {
        buf = readFileSync(p.path);
      } catch (e) {
        const msg = '跳过 ' + p.path + '：读取失败（' + (e?.message || e) + '）';
        out.skipped.push(msg);
        console.warn('[project-docs] ' + msg);
        continue;
      }
      if (buf.length > maxFile) {
        out.skipped.push('跳过 ' + p.path + '：读到的 ' + buf.length + ' 字节超过单文件上限');
        continue;
      }
      let raw;
      try {
        // fatal:true → 二进制/GBK 直接报错跳过。容错解码会把乱码喂给模型，比不注入更糟：
        // 她会把乱码里的字当真去执行「约定」。
        raw = new TextDecoder('utf-8', { fatal: true }).decode(buf);
      } catch (e) {
        const msg = '跳过 ' + p.path + '：不是合法 UTF-8（' + (e?.message || e) + '）';
        out.skipped.push(msg);
        console.warn('[project-docs] ' + msg);
        continue;
      }
      /* CRLF → LF：主人用记事本写出来一定是 CRLF，不归一则换行符都会让前缀字节变一下，
       * 前缀缓存命中率白丢。 */
      const content = raw.replace(/\r\n?/g, '\n').trim();
      if (!content) {
        out.skipped.push('跳过 ' + p.path + '：空文件');
        continue;
      }
      entries.push({
        path: p.path, kind: p.kind, rel: labelFor(list, p.path), content,
        fullBytes: Buffer.byteLength(content, 'utf8'),
      });
    }

    /* 第四步：按预算拼。预算只算正文，段头是固定开销（Codex 也只算 contents.len()） */
    const parts = [];
    let remaining = budget;
    let total = 0;
    let injected = 0;
    for (const e of entries) {
      total += e.fullBytes;
      if (remaining <= 0) continue; // 预算耗尽：这段不注入，字节数仍记进「未注入」
      let piece = e.content;
      if (e.fullBytes > remaining) piece = cutUtf8(Buffer.from(e.content, 'utf8'), remaining);
      const got = Buffer.byteLength(piece, 'utf8');
      if (got === 0) { remaining = 0; continue; } // 预算连第一个字符都放不下：段头也别发
      parts.push(section(e.rel, piece));
      remaining -= got;
      injected += got;
      out.files.push({
        path: e.path, kind: e.kind, bytes: got, order: out.files.length, rel: e.rel, fullBytes: e.fullBytes,
      });
    }
    if (injected === 0) {
      out.skipped.push('跳过全部：预算 ' + budget + ' 字节连一个字符都放不下');
      return out;
    }

    out.bytes = injected;
    out.totalBytes = total;
    out.truncated = total > injected;
    out.text = parts.join('\n\n');
    if (out.truncated) {
      const left = total - injected;
      out.text += '\n\n[已截断：还有 ' + left + ' 字节未注入，用 read_file 看原文]';
    }
    return out;
  } catch (e) {
    console.warn('[project-docs] 发现过程异常，按「没有说明」处理：' + (e?.message || e));
    return { files: [], text: '', bytes: 0, totalBytes: 0, truncated: false, skipped: ['内部异常：' + (e?.message || e)] };
  }
}

/* ── 缓存：按 (path, mtimeMs, size) 判命中，5 秒 TTL，LRU 8 条 ──────────────────
 * 为什么不是「纯 5 秒 TTL」：主人刚写完约定就想立刻生效，纯 TTL 最多慢 5 秒，她以为功能坏了。
 * 先 stat 再比签名 → 改过立刻重读，没改就白拿缓存；代价只是 3 个文件名 × 3 层 = 9 次 stat（很便宜、不读盘）。
 * 为什么还要 TTL：并发会话多时 stat 也会累积，5 秒内同一根组合不必重算。
 */
const CACHE = new Map();
function signature(list) {
  const bits = [];
  for (const r of list) {
    for (const c of CANDIDATES) {
      const st = statFile(join(r.dir, c.name));
      bits.push(c.name + ':' + (st ? st.mtimeMs + ':' + st.size : '-'));
    }
  }
  return bits.join('|');
}
function cacheKey(list, budget, blocked) {
  return list.map((r) => r.key).join('>') + '#' + budget + '#'
    + (blocked.length ? blocked.map((b) => b.key).join('>') : '-');
}
function cacheLookup(key, sig, ttl) {
  const hit = CACHE.get(key);
  if (!hit) return null;
  if (hit.sig !== sig || Date.now() - hit.at > ttl) { CACHE.delete(key); return null; }
  CACHE.delete(key); // 命中也挪到队尾（Map 的插入序就是 LRU 序）
  CACHE.set(key, hit);
  return hit.text;
}
function cacheStore(key, sig, text) {
  CACHE.delete(key);
  CACHE.set(key, { at: Date.now(), sig, text });
  while (CACHE.size > CACHE_MAX_ENTRIES) {
    const oldest = CACHE.keys().next().value;
    if (oldest === undefined) break;
    CACHE.delete(oldest);
  }
}
/** 测试用（也方便主人改完文件立刻重算）；正常链路不需要调 */
export function clearProjectDocsCache() { CACHE.clear(); }

/**
 * 现算三个根（外 → 内）：仓库根、共享区、这个会话自己的工作区。
 *
 * 为什么用 createRequire 而不是计划书写的 dynamic import：
 *   · dynamic import() 只能异步，而调用点（agent.mjs 的 contextMessage）是同步函数，
 *     为了它把整条链路改成 async 不值得；
 *   · Node 24 支持 require(ESM)，且与 import 共用同一份 ESM 实例（实测同一函数对象），
 *     不会重复初始化 config；
 *   · 懒加载 + 失败降级，才能做到「workspace.mjs 挂了这个功能也拖不动主链路」。
 */
function rootsFor(sessionId) {
  const req = createRequire(import.meta.url);
  const ws = req('../workspace.mjs');
  const cfg = req('../config.mjs');
  const roots = [];
  if (cfg && cfg.config && cfg.config.root) roots.push(cfg.config.root);
  if (ws && typeof ws.sharedWorkspace === 'function') roots.push(ws.sharedWorkspace());
  if (ws && typeof ws.workspaceFor === 'function') roots.push(ws.workspaceFor(String(sessionId ?? '')));
  return roots;
}

/**
 * 给上下文用的整段，段头固定为 PROJECT_DOCS_TITLE。没有文件 / 被关掉 / 任何异常 → ''。
 * 硬要求：未配置时上下文前缀必须零变化（所以这里连换行都不返回）。
 *
 * 接线方只需要在 contextMessage() 尾部加：
 *   const docs = projectDocsBlock({ sessionId: sid });
 *   if (docs) ...把 docs 拼进去（拼进 system 尾部或作为一条 user 段都行，空串时一个字都不加）
 *
 * @param {object} [opts]
 * @param {string} [opts.sessionId] 当前会话 id（拿不到就传 ''）
 * @param {string[]} [opts.roots] 只给门禁/接线测试用：显式指定外→内的根；不传才现算
 */
export function projectDocsBlock({ sessionId = '', roots } = {}) {
  if (envOff('PROJECT_DOCS')) return '';
  try {
    const dirs = normalizeRoots(roots === undefined ? rootsFor(sessionId) : roots);
    if (!dirs.length) return '';
    const budget = maxBytesFromEnv();
    if (budget <= 0) return '';
    const blocked = normalizeRoots(untrustedDirsFromEnv());
    const key = cacheKey(dirs, budget, blocked);
    const sig = signature(dirs);
    const cached = cacheLookup(key, sig, cacheTtlFromEnv());
    if (cached !== null) return cached;
    const found = discoverProjectDocs({
      roots: dirs.map((d) => d.dir),
      maxBytes: budget,
      untrustedRoots: blocked.map((b) => b.dir),
    });
    const text = found.text ? PROJECT_DOCS_TITLE + '\n\n' + found.text : '';
    cacheStore(key, sig, text);
    return text;
  } catch (e) {
    // 兜底：宁可这一轮没有项目说明，也不能因为读一个可选的说明书把整轮打挂
    console.warn('[project-docs] 组装失败，本轮不注入：' + (e?.message || e));
    return '';
  }
}
