/**
 * Trace 层 —— 一轮对话的完整轨迹，可回放。
 *
 * 和 log 的区别：
 *   log   是给「排查系统问题」用的，跨模块、按天分文件。
 *   trace 是给「看她这一轮到底干了什么」用的，按 turnId 分文件，一步一行。
 *
 * 文件：traces/<turnId>.jsonl
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const TRACE_DIR = join(DATA_DIR, 'traces');
const MAX_TRACE_BYTES = 8 * 1024 * 1024;
const MAX_TRACE_FILES = 500;

let _ready = false;
function ensureDir() {
  if (_ready) return;
  try {
    if (!existsSync(TRACE_DIR)) mkdirSync(TRACE_DIR, { recursive: true });
    _ready = true;
  } catch {
    /* noop */
  }
}

/** 生成一个 turnId：时间戳 + 短随机。可读、可排序、不撞。 */
export function newTurnId() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}-${rand}`;
}

/**
 * 一个 turn 的写入器。
 * 用工厂而不是单例：并发多会话时各写各的文件，不会串。
 */
export function createTrace(turnId, meta = {}) {
  ensureDir();
  const file = join(TRACE_DIR, `${turnId}.jsonl`);
  let bytes = 0;
  let closed = false;

  function write(step, fields = {}) {
    if (closed) return;
    if (bytes > MAX_TRACE_BYTES) return; // 超限就停写，别撑爆磁盘
    try {
      const rec = { t: Date.now(), step, ...fields };
      const line = JSON.stringify(rec) + '\n';
      appendFileSync(file, line, 'utf8');
      bytes += Buffer.byteLength(line);
    } catch {
      /* noop */
    }
  }

  write('trace.open', meta);

  return {
    turnId,
    file,
    /** 记录一步。 */
    step: write,
    /** 关闭（幂等）。 */
    close(fields = {}) {
      if (closed) return;
      write('trace.close', fields);
      closed = true;
      prune();
    },
    /** 读回来（调试/回放用）。 */
    read() {
      try {
        return readFileSync(file, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => {
            try {
              return JSON.parse(l);
            } catch {
              return { raw: l };
            }
          });
      } catch {
        return [];
      }
    },
  };
}

/** 只保留最近 MAX_TRACE_FILES 个 trace，旧的删掉。 */
function prune() {
  try {
    const files = readdirSync(TRACE_DIR)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ f, m: statSync(join(TRACE_DIR, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    for (const { f } of files.slice(MAX_TRACE_FILES)) {
      try {
        unlinkSync(join(TRACE_DIR, f));
      } catch {
        /* 占用中就算了 */
      }
    }
  } catch {
    /* noop */
  }
}

export function listTraces(limit = 50) {
  ensureDir();
  try {
    return readdirSync(TRACE_DIR)
      .filter((f) => f.endsWith('.jsonl'))
      .map((f) => ({ id: f.replace(/\.jsonl$/, ''), m: statSync(join(TRACE_DIR, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export function readTrace(turnId) {
  try {
    return readFileSync(join(TRACE_DIR, `${turnId}.jsonl`), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
  } catch {
    return null;
  }
}

export const TRACE_DIR_PATH = TRACE_DIR;
