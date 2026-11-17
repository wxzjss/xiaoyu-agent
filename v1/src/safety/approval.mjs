/**
 * 审批层 —— 所有工具调用的唯一闸门。
 *
 * 位置：tools/index.mjs 的 dispatch 出口，任何工具都绕不过去。
 * 这是 v0 最大的教训：护栏写在某个工具内部，别的工具就漏了。
 *
 * 三态：allow / deny / ask
 * ask 时通过 askFn 向上要答复；没有 askFn 或超时 → deny（失败关闭）。
 */
import { config } from '../config.mjs';
import { decide } from './policy.mjs';
import { VERDICT } from '../core/events.mjs';
import { warn, info } from '../obs/log.mjs';

/** 挂起中的审批请求：id → resolve */
const PENDING = new Map();
let _seq = 0;

/**
 * 问人类。返回 Promise<boolean>。
 * 超时、没有通道、通道报错 —— 一律 false。
 */
export function ask({ toolName, args, reason, risk, askFn, timeout = config.approvalTimeout }) {
  if (typeof askFn !== 'function') {
    warn('safety.approval', 'no_channel', { tool: toolName, reason });
    return Promise.resolve(false);
  }

  const id = `ask_${Date.now()}_${++_seq}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (yes) => {
      if (settled) return;
      settled = true;
      PENDING.delete(id);
      clearTimeout(timer);
      resolve(yes === true);
    };
    const timer = setTimeout(() => {
      warn('safety.approval', 'timeout', { tool: toolName, id });
      finish(false);
    }, Math.max(1000, timeout));

    PENDING.set(id, finish);

    Promise.resolve()
      .then(() => askFn({ id, toolName, args, reason, risk }))
      .then((yes) => finish(yes === true))
      .catch((e) => {
        warn('safety.approval', 'ask_failed', { tool: toolName, err: e });
        finish(false);
      });
  });
}

/** 前端答复（HTTP 路由调它）。 */
export function answer(id, yes) {
  const fn = PENDING.get(id);
  if (!fn) return false;
  fn(yes === true);
  return true;
}

/** 有没有挂起中的请求（排查用）。 */
export function pendingCount() {
  return PENDING.size;
}

/**
 * 完整闸门：判定 → 必要时问 → 给出最终结论。
 *
 * @returns {Promise<{allowed:boolean, verdict:string, risk:string, reason:string}>}
 */
export async function gate(toolName, args, ctx = {}) {
  const d = decide(toolName, args);

  if (d.verdict === VERDICT.ALLOW) {
    info('safety.approval', 'allow', { tool: toolName, risk: d.risk, reason: d.reason });
    return { allowed: true, ...d };
  }

  if (d.verdict === VERDICT.DENY) {
    warn('safety.approval', 'deny', { tool: toolName, reason: d.reason });
    return { allowed: false, ...d };
  }

  /* ask */
  info('safety.approval', 'ask', { tool: toolName, reason: d.reason });
  const yes = await ask({ toolName, args, reason: d.reason, risk: d.risk, askFn: ctx.askFn, timeout: ctx.approvalTimeout });
  info('safety.approval', 'answered', { tool: toolName, yes });
  return { allowed: yes, verdict: yes ? VERDICT.ALLOW : VERDICT.DENY, risk: d.risk, reason: d.reason };
}
