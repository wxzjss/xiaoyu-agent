/**
 * 审批层 —— 所有工具调用的唯一闸门。
 *
 * 位置：tools/index.mjs 的 dispatch 出口，任何工具都绕不过去。
 * 这是 v0 最大的教训：护栏写在某个工具内部，别的工具就漏了。
 *
 * 三态：allow / deny / ask
 * ask 时通过 askFn 向上要答复；没有 askFn 或超时 → deny（失败关闭）。
 *
 * 【超时策略】实测教训：
 *   原来一律 60 秒，实测一条 `dir /a` 判断成 unknown 就干等 60 秒，
 *   连问三轮会话卡死 3 分钟 —— 没人守着界面时完全没法用。
 *   现在分档：能自动判的绝不问；真要问的，默认 25 秒，
 *   而且「同一轮里同类命令问过一次，后续按上次的答案走」。
 */
import { config } from '../config.mjs';
import { decide } from './policy.mjs';
import { isTrusted, trust } from './trust.mjs';
import { VERDICT } from '../core/events.mjs';
import { warn, info } from '../obs/log.mjs';

/** 挂起中的审批请求：id → resolve */
const PENDING = new Map();
let _seq = 0;

/**
 * 本轮记忆 —— 同一个命令模式问过一次，这一轮就不再问第二次。
 * key 用「工具名 + 命令首词」，比如 run_command:dir。
 * 存在 ctx 里，不跨轮（跨轮就该重新确认）。
 */
function memoKey(toolName, args) {
  if (toolName === 'run_command') {
    const first = String(args?.command || '').trim().split(/[\s;|&]/)[0].toLowerCase();
    return `run:${first}`;
  }
  return `${toolName}:${args?.path ? String(args.path).split(/[/\\]/).pop() : ''}`;
}

/**
 * 问人类。返回 Promise<{yes:boolean, remember:boolean}>。
 * 超时、没有通道、通道报错 —— 一律按「不许」。
 */
export function ask({ toolName, args, reason, risk, askFn, timeout = config.approvalTimeout }) {
  if (typeof askFn !== 'function') {
    warn('safety.approval', 'no_channel', { tool: toolName, reason });
    return Promise.resolve({ yes: false, remember: false });
  }

  const id = `ask_${Date.now()}_${++_seq}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (answer) => {
      if (settled) return;
      settled = true;
      PENDING.delete(id);
      clearTimeout(timer);
      resolve(typeof answer === 'object' && answer ? { yes: answer.yes === true, remember: answer.remember === true } : { yes: answer === true, remember: false });
    };
    const timer = setTimeout(() => {
      warn('safety.approval', 'timeout', { tool: toolName, id });
      finish(false);
    }, Math.max(1000, timeout));

    PENDING.set(id, finish);

    Promise.resolve()
      .then(() => askFn({ id, toolName, args, reason, risk }))
      .then((answer) => finish(answer))
      .catch((e) => {
        warn('safety.approval', 'ask_failed', { tool: toolName, err: e });
        finish(false);
      });
  });
}

/** 前端答复（HTTP 路由调它）。 */
export function answer(id, yes, remember = false) {
  const fn = PENDING.get(id);
  if (!fn) return false;
  fn({ yes: yes === true, remember: remember === true });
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

  /* ask —— 先看这一轮有没有问过同类 */
  const key = memoKey(toolName, args);
  const memo = ctx.approvalMemo;
  if (memo && memo.has(key)) {
    const prev = memo.get(key);
    info('safety.approval', 'memo', { tool: toolName, key, yes: prev });
    return { allowed: prev, verdict: prev ? VERDICT.ALLOW : VERDICT.DENY, risk: d.risk, reason: d.reason + '（本轮已问过）' };
  }

  /* 再看长期信任表 —— 用户说过「以后这类别问」 */
  if (toolName === 'run_command' && (await isTrusted(args.command))) {
    info('safety.approval', 'trusted', { tool: toolName, cmd: String(args.command).slice(0, 80) });
    return { allowed: true, verdict: VERDICT.ALLOW, risk: d.risk, reason: '已信任这类命令' };
  }

  info('safety.approval', 'ask', { tool: toolName, reason: d.reason });
  const timeout = ctx.approvalTimeout ?? config.approvalTimeout;
  const ans = await ask({ toolName, args, reason: d.reason, risk: d.risk, askFn: ctx.askFn, timeout });

  /* 用户勾了「以后别问」→ 记进信任表 */
  if (ans.yes && ans.remember && toolName === 'run_command') {
    await trust(args.command);
    info('safety.approval', 'trust_added', { cmd: String(args.command).slice(0, 80) });
  }

  /* 记进本轮记忆 */
  if (memo) memo.set(key, ans.yes);

  info('safety.approval', 'answered', { tool: toolName, yes: ans.yes, remember: ans.remember });
  return { allowed: ans.yes, verdict: ans.yes ? VERDICT.ALLOW : VERDICT.DENY, risk: d.risk, reason: d.reason };
}
