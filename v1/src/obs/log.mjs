/**
 * 日志层 —— 全项目唯一的日志出口。
 *
 * 设计取舍：
 *   · JSONL，一行一个事件，方便 grep / jq / 直接丢给模型看。
 *   · 按日期分文件：logs/2026-11-17.jsonl。单文件超 32MB 自动换卷。
 *   · 同步 append（appendFileSync）：几微秒，但保证进程被 kill 也留得住最后一行。
 *   · 绝不因为日志失败而影响主流程 —— 全部 try/catch 吞掉。
 */
import { appendFileSync, existsSync, mkdirSync, statSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../config.mjs';

const LOG_DIR = join(DATA_DIR, 'logs');
const MAX_BYTES = 32 * 1024 * 1024;

let _dirReady = false;
function ensureDir() {
  if (_dirReady) return;
  try {
    if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
    _dirReady = true;
  } catch {
    /* 目录建不了就静默降级，别把主流程带崩 */
  }
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function currentFile() {
  return join(LOG_DIR, today() + '.jsonl');
}

/** 超过上限就换卷：xxx.jsonl → xxx.1.jsonl（最多保留 3 卷）。 */
function rotateIfNeeded(file) {
  try {
    if (!existsSync(file)) return;
    if (statSync(file).size < MAX_BYTES) return;
    for (let i = 3; i >= 1; i--) {
      const from = i === 1 ? file : file.replace(/\.jsonl$/, `.${i - 1}.jsonl`);
      const to = file.replace(/\.jsonl$/, `.${i}.jsonl`);
      if (existsSync(from)) {
        try {
          renameSync(from, to);
        } catch {
          /* 占用中就跳过 */
        }
      }
    }
  } catch {
    /* 换卷失败不影响写 */
  }
}

/** 把 Error 转成可序列化对象。 */
function errToObj(e) {
  if (!e) return undefined;
  if (typeof e === 'string') return { message: e };
  return {
    name: e.name,
    message: e.message,
    stack: String(e.stack || '').split('\n').slice(0, 8).join('\n'),
    code: e.code,
  };
}

/**
 * 写一条日志。
 * @param {string} level  debug|info|warn|error
 * @param {string} scope  模块名，如 core.loop / tools.shell
 * @param {string} event  事件名
 * @param {object} [fields] 附加字段
 */
export function log(level, scope, event, fields = {}) {
  ensureDir();
  const rec = {
    t: new Date().toISOString(),
    lv: level,
    sc: scope,
    ev: event,
    ...fields,
  };
  if (rec.err instanceof Error) rec.err = errToObj(rec.err);
  try {
    const file = currentFile();
    rotateIfNeeded(file);
    appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
  } catch {
    /* 日志失败不许影响业务 */
  }
  /* 开发态同时打到控制台：只有 warn/error 才打，免得刷屏 */
  if (level === 'error' || level === 'warn') {
    try {
      console[level === 'error' ? 'error' : 'warn'](`[${scope}] ${event}`, fields.err?.message || fields.message || '');
    } catch {
      /* noop */
    }
  }
}

export const debug = (scope, event, fields) => log('debug', scope, event, fields);
export const info = (scope, event, fields) => log('info', scope, event, fields);
export const warn = (scope, event, fields) => log('warn', scope, event, fields);
export const error = (scope, event, fields) => log('error', scope, event, fields);

export const LOG_DIR_PATH = LOG_DIR;
