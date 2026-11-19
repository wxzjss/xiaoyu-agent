/**
 * 【2026-11-19 新增·工具「正在跑」的账，必须落盘】
 *
 * 实测挖出来的：进程在「工具已经跑完、结果还没写回历史」那一刻被杀，
 * 重启后模型完全不知道自己调过什么，于是**原样再执行一遍**。
 *
 * 为什么只看会话历史不够：
 *   · 会话文件（sessions/<id>.json）是**整轮结束**才落盘的；
 *   · 中途被杀，那一轮的 assistant(tool_calls) 压根没写进去；
 *   · 所以 repairHistory 在续跑时什么也收不到 —— 历史里根本没有这次调用。
 *
 * 草稿（turn-draft）只存正文，没有工具。
 *
 * 所以这里单独记一本小账：**工具开始执行前写一条，跑完删一条**。
 * 重启时还留在账上的，就是「已经开始跑、但结果没等到」的那些 —— 这比从
 * 历史里猜准得多，也是唯一能覆盖「整轮没落盘」这种情形的证据。
 *
 * 只记名字和参数摘要，不记结果（结果可能很大）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.mjs';

const DIR = join(config.dataDir, '.state', 'tool-journal');
const MAX_KEEP = 40;      // 一个会话最多同时挂着这么多条（防止异常时无限增长）
const ARG_CAP = 200;      // 参数只留开头，够模型认出「这是哪一次调用」

function ensureDir() {
  if (!existsSync(DIR)) {
    try { mkdirSync(DIR, { recursive: true }); } catch {}
  }
}

function pathOf(sessionId) {
  const safe = String(sessionId || 'default').replace(/[^\w.-]/g, '_');
  return join(DIR, safe + '.json');
}

function readRaw(sessionId) {
  try {
    const j = JSON.parse(readFileSync(pathOf(sessionId), 'utf8'));
    return Array.isArray(j?.running) ? j : { running: [] };
  } catch {
    return { running: [] };
  }
}

function writeRaw(sessionId, data) {
  try {
    ensureDir();
    writeFileSync(pathOf(sessionId), JSON.stringify(data), 'utf8');
  } catch { /* 记不上绝不能拖累干活 */ }
}

/** 工具开始执行。幂等：同一个 id 重复调用只留一条。 */
export function beginTool(sessionId, call) {
  try {
    if (!call || !call.id) return;
    const name = String(call.function?.name || call.name || '');
    if (!name) return;
    const raw = readRaw(sessionId);
    if (raw.running.some((x) => x && x.id === call.id)) return;
    raw.running.push({
      id: String(call.id),
      name,
      args: String(call.function?.arguments ?? call.arguments ?? '').replace(/\s+/g, ' ').slice(0, ARG_CAP),
      at: Date.now(),
    });
    if (raw.running.length > MAX_KEEP) raw.running = raw.running.slice(-MAX_KEEP);
    writeRaw(sessionId, raw);
  } catch { /* 同上 */ }
}

/** 工具跑完了（不管成功失败）—— 从账上划掉。 */
export function endTool(sessionId, id) {
  try {
    const raw = readRaw(sessionId);
    const before = raw.running.length;
    raw.running = raw.running.filter((x) => x && x.id !== id);
    if (raw.running.length !== before) writeRaw(sessionId, raw);
  } catch {}
}

/** 还挂在账上、且还没跟模型说过的（= 开始了、没等到结果）。 */
export function liveTools(sessionId) {
  try {
    return readRaw(sessionId).running.filter((x) => x && x.name && !x.told);
  } catch {
    return [];
  }
}

/**
 * 这几条已经在续跑提示里跟她讲过了，别再重复。
 *
 * 为什么不是直接删：删了就等于「当没发生过」。万一这一轮又崩，
 * 她其实已经在上一条上下文里被告知过 —— 留着标记语义更准；
 * 而没标记过的（= 从没提过）下次仍然会报。
 */
export function markTold(sessionId, ids) {
  try {
    const set = new Set((ids || []).map((x) => String(x)));
    if (!set.size) return;
    const raw = readRaw(sessionId);
    let hit = false;
    for (const x of raw.running) {
      if (x && set.has(String(x.id)) && !x.told) { x.told = true; hit = true; }
    }
    if (hit) writeRaw(sessionId, raw);
  } catch {}
}

/** 整轮正常收尾 / 主人主动清空时，把账抹掉。 */
export function clearTools(sessionId) {
  try {
    const p = pathOf(sessionId);
    if (existsSync(p)) unlinkSync(p);
  } catch {}
}
