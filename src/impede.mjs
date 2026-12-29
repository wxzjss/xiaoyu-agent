/**
 * 【报错转修投递 · 2026-12-29 主人钦点】
 *
 * 主人原话：「将报错文件所在路径告知当前会话 AI，并要求她直接修。同时不止这种情况，
 * 其他任何报错都要以文件＋路径形式告知给触发这种事情的会话 AI。如果不能确定是哪个
 * 会话 AI 触发的或压根不是因为某个 AI 触发的，就随机告知给任何一个正在运行的会话
 * AI，如果没有正在运行的 AI 就新建一个会话并把报错信息交给该会话 AI 要求其去修」
 *
 * 落地分工（本模块只管「收工单＋落盘＋去重」，投递在 server.mjs）：
 *   · reportFixTicket({source, file, reason, detail?, sessionId?}) —— 任何模块报错时调：
 *     带 sessionId 就进回执表（server.mjs 取走后 steer 给那个会话）；不带就进待投队列
 *     （pending），server.mjs 启动/空闲时随机挑一个在跑会话投，实在没有就新建会话投。
 *   · 工单文案一律带「文件：<绝对路径>」「原因：<错误>」，投递时包成 _sysNote 系统提示
 *     （仅 AI 可见，不冒充主人原话），正文要求她「直接修，别只汇报知道了」。
 *   · 去重：同 source+file+reason 指纹 10 分钟内只收一张，后来的只计数（count++），
 *     防同一故障刷屏轰炸会话 AI；计数会写进工单文案（「第 N 次」）。
 *   · 落盘 <数据目录>/.state/fix-tickets.json：{pending:[], routed:{sid:[...]}, seen:{}}
 *     进程重启不丢工单；取走即删（投递成功的才删，投不到的留着下次再投）。
 *
 * 本模块与 knowledge.mjs 的差别：知识卡写盘失败是吞掉的（老规矩「不能拖垮对话」）；
 * 本模块的工单通道自己失败也只吞日志 —— 投递链路不能反过来把报错点本身掐死。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config.mjs';

const DIR = join(config.dataDir, '.state');
const FILE = join(DIR, 'fix-tickets.json');
const DEDUP_MS = 10 * 60 * 1000;
const MAX_PENDING = 50;
const MAX_ROUTED_PER_SID = 20;

/** 指纹：source|file|reason 前 240 字 的 sha256 前 16 位（reason 太长会抖，截断保稳定） */
export function fixTicketKey(t) {
  const src = String((t && t.source) || '').trim();
  const file = String((t && t.file) || '').trim();
  const reason = String((t && t.reason) || '').trim().slice(0, 240);
  return createHash('sha256').update(src + '|' + file + '|' + reason).digest('hex').slice(0, 16);
}

function loadAll() {
  try {
    if (!existsSync(FILE)) return { pending: [], routed: {}, seen: {} };
    const d = JSON.parse(readFileSync(FILE, 'utf8'));
    return {
      pending: Array.isArray(d?.pending) ? d.pending : [],
      routed: (d && d.routed && typeof d.routed === 'object') ? d.routed : {},
      seen: (d && d.seen && typeof d.seen === 'object') ? d.seen : {},
    };
  } catch {
    return { pending: [], routed: {}, seen: {} };
  }
}

function saveAll(state) {
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(FILE, JSON.stringify(state, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}

function normTicket(t) {
  const o = (t && typeof t === 'object') ? t : {};
  return {
    source: String(o.source || 'unknown').slice(0, 60),
    file: String(o.file || '').trim(),
    reason: String(o.reason || '').trim().slice(0, 1000),
    detail: String(o.detail || '').trim().slice(0, 1000),
    sessionId: String(o.sessionId || '').trim(),
    at: Number.isFinite(Number(o.at)) ? Number(o.at) : Date.now(),
    count: Number.isFinite(Number(o.count)) && Number(o.count) > 0 ? Math.floor(Number(o.count)) : 1,
  };
}

/**
 * 收一张报错工单。返回 {ok, deduped, key}。
 * 带 sessionId → 进 routed[sid]（等 server.mjs 取走 steer）；不带 → 进 pending。
 * 同指纹 10 分钟内重复 → 只给原单 count++/刷新 at，不新建。
 */
export function reportFixTicket(ticket) {
  try {
    const t = normTicket(ticket);
    if (!t.reason && !t.file) return { ok: false, error: '工单既没文件也没原因' };
    const key = fixTicketKey(t);
    const state = loadAll();
    const now = Date.now();
    const prev = state.seen[key];
    if (prev && (now - Number(prev.at || 0)) < DEDUP_MS) {
      prev.count = (Number(prev.count) || 1) + 1;
      prev.at = now;
      state.seen[key] = prev;
      /* 原单还在队列里就同步它的计数，投递文案能显示「第 N 次」 */
      const bump = (list) => {
        for (const x of list) if (fixTicketKey(x) === key) { x.count = prev.count; x.at = now; }
      };
      bump(state.pending);
      for (const sid of Object.keys(state.routed)) bump(state.routed[sid] || []);
      saveAll(state);
      return { ok: true, deduped: true, key };
    }
    state.seen[key] = { at: now, count: 1, source: t.source, file: t.file };
    /* 清理过期指纹，防 seen 无限长大 */
    for (const k of Object.keys(state.seen)) {
      if (now - Number(state.seen[k].at || 0) > DEDUP_MS * 6) delete state.seen[k];
    }
    if (t.sessionId) {
      const arr = state.routed[t.sessionId] || (state.routed[t.sessionId] = []);
      arr.push(t);
      if (arr.length > MAX_ROUTED_PER_SID) arr.splice(0, arr.length - MAX_ROUTED_PER_SID);
    } else {
      state.pending.push(t);
      if (state.pending.length > MAX_PENDING) state.pending.splice(0, state.pending.length - MAX_PENDING);
    }
    saveAll(state);
    return { ok: true, deduped: false, key };
  } catch (e) {
    try { console.warn('[impede] 收工单失败：' + String((e && e.message) || e)); } catch {}
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 取走某会话的定点工单（取走即删，返回数组） */
export function takeRoutedTickets(sessionId) {
  try {
    const sid = String(sessionId || '').trim();
    if (!sid) return [];
    const state = loadAll();
    const arr = state.routed[sid] || [];
    if (!arr.length) return [];
    delete state.routed[sid];
    saveAll(state);
    return arr;
  } catch {
    return [];
  }
}

/** 取走全部待投工单（取走即删；调用方投不出去时用 reportFixTicket 重新投） */
export function takePendingTickets() {
  try {
    const state = loadAll();
    const arr = state.pending;
    if (!arr.length) return [];
    state.pending = [];
    saveAll(state);
    return arr;
  } catch {
    return [];
  }
}

/** 只看不取（探针/状态页用） */
export function peekTickets() {
  const state = loadAll();
  let routedCount = 0;
  for (const sid of Object.keys(state.routed)) routedCount += (state.routed[sid] || []).length;
  return { pending: state.pending.length, routed: routedCount, seen: Object.keys(state.seen).length };
}

/** 工单 → 给会话 AI 看的文本（文件＋路径＋原因＋要求直接修；明确标注程序通知、不是主人原话） */
export function formatFixTicket(t) {
  const o = normTicket(t);
  const lines = [
    '【程序报错工单 · 请直接修】（这是程序通知，不是主人原话；修好后在回复里说清动了哪个文件、怎么验的）',
    '文件：' + (o.file || '（未知）'),
    '原因：' + (o.reason || '（未知）'),
  ];
  if (o.detail) lines.push('补充：' + o.detail);
  if (o.source) lines.push('来源：' + o.source);
  if (o.count > 1) lines.push('注：同一个错误已出现 ' + o.count + ' 次（10 分钟内合并报的，可能还在复现）。');
  lines.push('请直接按上面路径打开文件修复；改完跑对应门禁验证，别只回「知道了」。');
  return lines.join('\n');
}

/** 一批工单拼成一条投递文本（单条短的就一条，多的合并并截断，防一口气塞爆） */
export function formatFixTickets(list) {
  const arr = Array.isArray(list) ? list : [];
  if (!arr.length) return '';
  if (arr.length === 1) return formatFixTicket(arr[0]);
  const head = '【程序报错工单一批 ' + arr.length + ' 张 · 请逐张修】（程序通知，不是主人原话）';
  const body = arr.slice(0, 8).map((t, i) => (i + 1) + '. ' + formatFixTicket(t)).join('\n---\n');
  return head + '\n' + body + (arr.length > 8 ? '\n（还有 ' + (arr.length - 8) + ' 张没列全，修完这批再看 fix-tickets 队列。）' : '');
}
