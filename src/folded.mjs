/**
 * folded.mjs —— 被压段原文只读存档 + 当前段指纹（currentSegId）。
 *
 * 【1.1.79 删过、1.1.111 恢复（主人新令）】
 * 1.1.79 按当时令删了存盘（Codex 式：摘要接管窗口、原文不存盘），结果压缩几次后
 * 滚轮触顶只能看到摘要、以前的消息全看不到。主人新令：保留【这段对话已压缩】
 * 摘要条与【看摘要】，同时触顶后再往上滚一次解锁历史原文——**只画给人看，
 * 不注回模型上下文**（对标 WorkBuddy：压缩只是往 timeline 插一条摘要事件，
 * 原始消息一条不少；这里等价做法是存档只读、前端 prepend 画回）。
 *
 * 口径（写死，防再混）：
 *   · 存档不进上下文：saveSegment 落盘 .state/folded/<sid>/，**绝不**因为「解锁看
 *     过」就把原文拼回 messages 或系统提示；模型上下文仍只有摘要+尾巴（Codex 式压缩）。
 *   · 解锁条目前端画成普通气泡且**可操作**（主人 2026-12-30 修正）：编辑/删除只改
 *     存档文件本身（上下文不动）；回退/分支是主人明确点的动作，那时才由 server
 *     把存档消息物化到会话头部再走现成逻辑（见 readSegmentMessages/materialize）。
 *     存档条目的「下标」永远是 seg-local，绝不拿它套 session.messages 的真下标。
 *   · 存储格式：一律存结构化 JSON（role/content/_text/at/tool_calls/附件字段全保留，
 *     编辑/删除/分支才改得动真身）；老 .txt 段（如小白曦 39 段）读时用 parseSegmentText
 *     尽力解析，解析不出的工具行只当普通文本画（可看、可删整段，不冒充可回退）。
 *   · 存盘失败不挡压缩（只 console.warn），跟 1.1.79 前「存不上整轮不压」不同——
 *     那时原文还在 messages 里、回滚便宜；现在恢复存档是加分项，坏了也不该卡住压缩。
 *
 * 【为什么 currentSegId 必须留】
 * 它不是存盘的编号，是「这一段历史」的指纹：段从哪开始 + 开头那句话。
 * 压缩记忆对段校验靠它（`【压缩记忆·seg-…】` 写的是哪个段）：
 * 号对得上才用这份摘要，对不上就重写——否则会拿上一段的摘要换这一段的原文。
 * dryPlan（探线）和真压隔几个小时算出来也必须一致，所以不能用时间戳、不能带随机数。
 */
import { mkdirSync, writeFileSync, readFileSync, statSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';

/** 一份会话的折叠存档目录。会话 id 里可能带奇怪字符（导入的、手改过的），一律洗掉。 */
function segDir(sessionId) {
  const sid = String(sessionId || 'unknown').replace(/[^\w-]/g, '_');
  return join(config.dataDir, '.state', 'folded', sid);
}

function indexFile(sessionId) {
  return join(segDir(sessionId), 'index.json');
}

/** 读索引。坏了当空的——索引坏不该让压缩失败，大不了这一段解锁不了（原文文件还在，只是没登记）。 */
export function readIndex(sessionId) {
  try {
    const raw = readFileSync(indexFile(sessionId), 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeIndex(sessionId, arr) {
  const dir = segDir(sessionId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(indexFile(sessionId), JSON.stringify(arr, null, 2), 'utf8');
}

/**
 * 把一条消息渲染成存档里的一段（一条消息一段，段头带序号/角色/时间）。
 * 不用 JSON.stringify：存档是给人解锁翻看的文本，JSON 会把内容埋掉；
 * 工具调用不能丢——「我到底跑过什么命令」往往是回头最想查的。
 */
function renderMessage(m, idx) {
  const role = String(m?.role || '?');
  const at = m?.at || m?.ts || m?.createdAt || m?._at;
  const when = at ? ' ' + new Date(Number(at)).toLocaleString('zh-CN') : '';
  const head = '--- #' + idx + ' [' + role + ']' + when + ' ---\n';
  const parts = [];
  const text = typeof m?.content === 'string' ? m.content : '';
  if (text) parts.push(text);
  if (Array.isArray(m?.content)) {
    for (const p of m.content) {
      if (p && typeof p.text === 'string') parts.push(p.text);
      else if (p && p.type) parts.push('（附件：' + p.type + '）');
    }
  }
  if (Array.isArray(m?.tool_calls) && m.tool_calls.length) {
    parts.push('[工具调用] ' + m.tool_calls.map((c) => {
      const n = c?.function?.name || c?.name || '?';
      const a = c?.function?.arguments ?? c?.arguments ?? '';
      return n + '(' + (typeof a === 'string' ? a : JSON.stringify(a)) + ')';
    }).join('\n'));
  }
  if (!parts.length) parts.push('（空）');
  return head + parts.join('\n') + '\n';
}

/**
 * 把被折掉的那一段存下来，登记进索引。
 * 返回登记项（含 id 与原文路径）；存不了返回 null——调用方不该因此中断压缩。
 *
 * id 形制与老档一致：seg-<from>-<to>-<时间戳>（index.json 里按 id 查段、
 * /api/csum-text 按同一 id 读）。段号指纹（currentSegId）在摘要消息里另写一行，
 * 服务端投影优先抠指纹、抠不到再按 from/to 猜（见 server.mjs csum 投影）。
 */
export function saveSegment({ sessionId, fromIndex, toIndex, messages, tokens, summary, reason }) {
  try {
    if (!sessionId) return null;
    const dir = segDir(sessionId);
    mkdirSync(dir, { recursive: true });
    const stamp = Date.now();
    const id = 'seg-' + fromIndex + '-' + toIndex + '-' + stamp;
    const file = join(dir, id + '.txt');
    /* 结构化 JSON 存档（2026-12-30）：老版纯文本存档丢了 _text/at/附件/tool_call_id，
     * 解锁条目想编辑/删除/分支只能改文本、改不到真身。现在消息原对象深拷贝落盘，
     * .txt 只作可读副本。readSegmentMessages 优先读 JSON，读不到再解析文本。 */
    const snaps = (messages || []).map((m) => {
      try { return JSON.parse(JSON.stringify(m)); } catch { return m; }
    });
    const body = snaps.map((m, i) => renderMessage(m, fromIndex + i)).join('\n');
    writeFileSync(file, body, 'utf8');
    try { writeFileSync(join(dir, id + '.json'), JSON.stringify(snaps), 'utf8'); } catch {}
    const entry = {
      id,
      from: fromIndex,
      to: toIndex,
      count: (messages || []).length,
      tokens: Number(tokens) || 0,
      at: stamp,
      reason: String(reason || ''),
      file,
      summary: String(summary || '').slice(0, 2000),
    };
    const idx = readIndex(sessionId);
    idx.push(entry);
    writeIndex(sessionId, idx);
    return entry;
  } catch (err) {
    try { console.warn('[folded] 存被压原文失败：', String((err && err.message) || err)); } catch {}
    return null;
  }
}

/** 列存档段目录（调试/排查用）。 */
export function listSegments(sessionId) {
  return readIndex(sessionId).map((e) => ({
    id: e.id,
    from: e.from,
    to: e.to,
    count: e.count,
    tokens: e.tokens,
    at: e.at ? new Date(e.at).toLocaleString('zh-CN') : '',
    reason: e.reason,
  }));
}

/** 按 id 查索引项（exact 或唯一前缀都认）。 */
export function findSegment(sessionId, id) {
  const want = String(id || '').trim();
  if (!want) return null;
  const idx = readIndex(sessionId);
  const exact = idx.find((e) => e && e.id === want);
  if (exact) return exact;
  const cands = idx.filter((e) => e && typeof e.id === 'string' && (e.id.startsWith(want + '-') || e.id === want));
  return cands.length === 1 ? cands[0] : null;
}

/** 按 id 读回原文（只认索引里登记过的 id，不接受路径参数）。 */
export function readSegment(sessionId, id) {
  const hit = findSegment(sessionId, id);
  if (!hit) return { ok: false, error: '没有这一段存档' };
  try {
    if (!existsSync(hit.file)) return { ok: false, error: '登记里有这一段，但原文文件不见了：' + hit.file };
    const size = statSync(hit.file).size;
    const text = readFileSync(hit.file, 'utf8');
    return { ok: true, id: hit.id, from: hit.from, to: hit.to, count: hit.count, size, text };
  } catch (err) {
    return { ok: false, error: '读原文失败：' + String((err && err.message) || err) };
  }
}

/* ── 结构化读回（2026-12-30，解锁条目可操作的地基）──────────────────
 * 优先读同目录 <id>.json（saveSegment 新写的真消息副本）；读不到（老 .txt 段）
 * 就解析文本。解析口径：段头 '--- #序号 [role] 时间 ---'，正文到下一段头前。
 * 老文本的工具行 '[工具调用] name(args)' 只当文本保留，不冒充 tool_calls——
 * 所以老段条目带 structured:false，前端不给回退/分支（无真结构可物化），
 * 但能看、能删整段、能编辑纯文本条目（编辑只改存档，不进上下文）。 */

/** 解析老版纯文本存档。返回 [{role, text, at}]，解析不出就空数组。
 * 段头格式（renderMessage 写）：`--- #序号 [role] 时间 ---`。
 * split 时 `--- #数字 [` 整段被吃掉，块首直接是 `role] 时间 ---`，
 * 所以正则不能再要求数字开头（2026-12-29 门禁抓到：旧正则恒不匹配，
 * 老段投影恒空、解锁看不到气泡）。 */
export function parseSegmentText(text) {
  const out = [];
  try {
    const blocks = String(text || '').split(/^--- #\d+ \[/m);
    for (const blk of blocks) {
      const m = blk.match(/^(\w+)\]\s*([^\n]*)\n([\s\S]*)$/);
      if (!m) continue;
      const at = Date.parse(m[2].replace(/\s*---\s*$/, '').trim()) || 0;
      out.push({ role: m[1] || 'user', text: m[3].replace(/\n+$/, ''), at: Number.isFinite(at) ? at : 0 });
    }
  } catch {}
  return out;
}

/**
 * 读回一整段的结构化消息（深拷贝，改它不碰存档文件）。
 * @returns {{ok:boolean, structured:boolean, messages:Array, error?:string}}
 *   structured=true 时 messages 是真消息对象数组；false 时是文本解析的近似条目，
 *   id 为 seg-local 下标，只能画、只能整段删/文本编辑，不可回退/分支。
 */
export function readSegmentMessages(sessionId, id) {
  const hit = findSegment(sessionId, id);
  if (!hit) return { ok: false, structured: false, messages: [], error: '没有这一段存档' };
  try {
    const jf = join(segDir(sessionId), hit.id + '.json');
    if (existsSync(jf)) {
      const arr = JSON.parse(readFileSync(jf, 'utf8'));
      if (Array.isArray(arr)) {
        return { ok: true, structured: true, id: hit.id, from: hit.from ?? null, to: hit.to ?? null, messages: arr };
      }
    }
  } catch {}
  const r = readSegment(sessionId, hit.id);
  if (!r.ok) return { ok: false, structured: false, messages: [], error: r.error };
  const parsed = parseSegmentText(r.text);
  return {
    ok: true, structured: false, id: hit.id, from: hit.from ?? null, to: hit.to ?? null,
    messages: parsed.map((p, i) => ({ role: p.role === 'assistant' ? 'assistant' : 'user', content: p.text, at: p.at || 0, _segLocal: i })),
  };
}

/** 把（可能被编辑/删除过的）结构化消息写回存档：JSON + 可读文本 + 索引计数同步。 */
export function writeSegmentMessages(sessionId, id, messages) {
  const hit = findSegment(sessionId, id);
  if (!hit) return { ok: false, error: '没有这一段存档' };
  try {
    const dir = segDir(sessionId);
    const list = Array.isArray(messages) ? messages : [];
    const snaps = list.map((m) => { try { return JSON.parse(JSON.stringify(m)); } catch { return m; } });
    writeFileSync(join(dir, hit.id + '.json'), JSON.stringify(snaps), 'utf8');
    const base = Number.isFinite(Number(hit.from)) ? Number(hit.from) : 0;
    writeFileSync(join(dir, hit.id + '.txt'), snaps.map((m, i) => renderMessage(m, base + i)).join('\n'), 'utf8');
    const idx = readIndex(sessionId);
    const e = idx.find((x) => x && x.id === hit.id);
    if (e) { e.count = snaps.length; writeIndex(sessionId, idx); }
    return { ok: true, count: snaps.length };
  } catch (err) {
    return { ok: false, error: '写存档失败：' + String((err && err.message) || err) };
  }
}

/** 删一整段存档（文件 + 索引）。删除是真删：解锁条目点删除、或回退砍到存档里时走这里。 */
export function deleteSegment(sessionId, id) {
  const hit = findSegment(sessionId, id);
  if (!hit) return { ok: false, error: '没有这一段存档' };
  try {
    const dir = segDir(sessionId);
    for (const f of [join(dir, hit.id + '.txt'), join(dir, hit.id + '.json')]) {
      try { if (existsSync(f)) unlinkSync(f); } catch {}
    }
    writeIndex(sessionId, readIndex(sessionId).filter((e) => e && e.id !== hit.id));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: '删存档失败：' + String((err && err.message) || err) };
  }
}

/**
 * 给「这一段」算一个稳定指纹：段起始下标 + 开头那条消息的前 300 字。
 *
 * @param {Array} messages  整份历史（可为空）
 * @param {string} sessionId 会话 id（不同会话同位置不同内容时区分用）
 * @returns {string} `seg-<起始下标>-<10 位十六进制>`
 */
export function currentSegId(messages, sessionId) {
  try {
    const list = Array.isArray(messages) ? messages : [];
    let head = 0;
    if (list[0] && list[0].role === 'system') head = 1;
    if (list[head] && list[head].context && !list[head].summary) head += 1;
    const m = list[head] || {};
    const txt = typeof m.content === 'string'
      ? m.content
      : JSON.stringify(m.tool_calls || m.content || '');
    const h = createHash('sha1')
      .update(String(sessionId || '') + '|' + head + '|' + String(txt).slice(0, 300))
      .digest('hex')
      .slice(0, 10);
    return 'seg-' + head + '-' + h;
  } catch {
    return '';
  }
}
