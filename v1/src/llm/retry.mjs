/**
 * 重试策略 —— 只重试「上游此刻不行」的错误，不重试「我们发错了」。
 *
 * 判定标准（照 v0 踩过的坑）：
 *   408 请求超时      → 重试
 *   409 冲突          → 重试（并发写）
 *   429 限流          → 重试，听 Retry-After
 *   5xx / 529 过载    → 重试
 *   4xx 其余          → 不重试（key 错、参数错，重试一万次也一样）
 *   连接被拒 / 流中断 → 重试
 */

export const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504, 529]);

/** 指数退避 + 抖动，封顶 60s。 */
export function backoffMs(attempt, base = 1000, cap = 60000) {
  const raw = base * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = Math.random() * base * 0.3;
  return Math.min(cap, Math.round(raw + jitter));
}

/** 这个错误值不值得再来一次。 */
export function isRetryable(err) {
  if (!err) return false;
  if (err.retryable === true) return true;
  if (err.retryable === false) return false;
  if (err.name === 'AbortError') return false;
  const code = err.code || err.cause?.code;
  if (code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'EPIPE' || code === 'EAI_AGAIN') {
    return true;
  }
  if (typeof err.status === 'number') return RETRY_STATUS.has(err.status);
  return false;
}

/**
 * 从响应头里读 Retry-After，转成毫秒。
 * 支持秒数和 HTTP 日期两种格式，封顶 2 分钟。
 */
export function retryAfterMs(headers) {
  try {
    const v = headers?.get?.('retry-after');
    if (!v) return 0;
    const asNum = Number(v);
    if (Number.isFinite(asNum) && asNum > 0) return Math.min(120000, asNum * 1000);
    const asDate = Date.parse(v);
    if (Number.isFinite(asDate)) return Math.min(120000, Math.max(0, asDate - Date.now()));
  } catch {
    /* noop */
  }
  return 0;
}

/**
 * 包一层重试。fn 抛错且可重试时按退避重来。
 * @param {Function} fn  async () => T
 * @param {object} opts  { attempts, onRetry }
 */
export async function withRetry(fn, opts = {}) {
  const attempts = opts.attempts ?? 4;
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn(i);
    } catch (e) {
      lastErr = e;
      if (!isRetryable(e) || i === attempts) break;
      const wait = e.retryAfter || backoffMs(i);
      opts.onRetry?.({ attempt: i, wait, err: e });
      await sleep(wait, opts.signal);
      if (opts.signal?.aborted) throw makeAbort();
    }
  }
  throw lastErr;
}

export function makeAbort(message = '已取消') {
  const e = new Error(message);
  e.name = 'AbortError';
  e.retryable = false;
  return e;
}

/** 可被 signal 打断的 sleep。 */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(makeAbort());
    const t = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(makeAbort());
    };
    function cleanup() {
      clearTimeout(t);
      signal?.removeEventListener?.('abort', onAbort);
    }
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}
