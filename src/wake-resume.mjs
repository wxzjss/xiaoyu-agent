/**
 * 睡眠 / 休眠醒来后，把睡死的那几轮接回来（2026-11-25 主人钦点）。
 *
 * 主人原话：「我希望能给小鱼Agent加上电脑从睡眠或休眠状态恢复后续跑」。
 *
 * ── 为什么以前不用管 ────────────────────────────────────────────
 * 合盖/休眠的时候整个进程是被冻住的，不是崩了。醒来以后：
 *   · 那一轮还挂在 runningTurns 里（abort 没被调过），前端照旧显示「运行中」；
 *   · 但底下那条 fetch / 流早就随网卡一起断了，永远等不到下一个事件。
 * 结果就是主人看到「她一直在跑」，实际上一个字都不会再来 —— 比崩了还难查，
 * 因为 diag.log 里连一行报错都没有。
 *
 * ── 这个模块干什么 ──────────────────────────────────────────────
 * ① createWakeDetector：判断「这次是不是真的睡过」。
 *    powerMonitor 的 'resume' 在 Windows 上锁屏解锁也会来一发（假唤醒），
 *    所以不能只听事件：配一个 5 秒心跳，醒来看 `now - lastBeat` 有没有
 *    远大于 5 秒（阈值 30 秒）。**事件 + 时间跳变两条都满足**才认。
 * ② createWakeResumer：醒来后先探活、再扫「睡死」的轮次，最后**走已有的
 *    resumeInterruptedTurn 那条路**把它们接回来（不另写一套续跑逻辑）。
 *
 * 边界：这个文件只做判断和编排，不碰磁盘、不碰 Electron。powerMonitor 的挂载
 * 在 electron/main.cjs，HTTP 入口在 src/server.mjs，依赖全由调用方注入 ——
 * 这样 scripts/check-wake-resume.mjs 能拿假依赖直接驱动它，不用起真服务。
 */

/** 心跳间隔：每 5 秒记一次「我还醒着」。 */
export const WAKE_HEARTBEAT_MS = 5000;

/** 时间跳变阈值：醒来发现距上次心跳超过 30 秒，才算真的睡过。
 *  为什么是 30 秒而不是 5 秒：定时器本身就有几十毫秒抖动，
 *  主进程偶尔被同步活卡住也会迟个一两秒；留 6 倍余量，既不误判也不漏判。 */
export const WAKE_GAP_CONFIRM_MS = 30000;

/** 「多久没新事件就算睡死了」的默认阈值。可用环境变量 XY_WAKE_STALL_MS 覆盖。 */
export const WAKE_STALL_DEFAULT_MS = 60000;

/** 探活退避序列：醒来那一刻 Wi-Fi 常常还没回来，别一醒就发请求。
 *  最多退避 3 次（5s / 15s / 45s），再不通就认命，等主人自己动。 */
export const WAKE_BACKOFF_MS = [5000, 15000, 45000];

/**
 * 读阈值。给测试和「临时改大一点看看」留的口子。
 * 非法值（0 / 负数 / 非数字）一律退回默认，别让一个错的环境变量把续跑关死。
 */
export function wakeStallMs(env = process.env) {
  const n = Number(env && env.XY_WAKE_STALL_MS);
  return Number.isFinite(n) && n > 0 ? n : WAKE_STALL_DEFAULT_MS;
}

/**
 * 唤醒检测器。只管「这次唤醒算不算数」，不管续跑。
 *
 * @param {object} opts
 * @param {() => number} [opts.now]            时钟（测试注入假时钟）
 * @param {Function} [opts.setIntervalFn]      定时器（测试注入，便于不真等）
 * @param {Function} [opts.clearIntervalFn]
 * @param {(info:{gapMs:number}) => void} [opts.onWake] 判定为真唤醒时回调
 * @param {(tag:string, msg?:string) => void} [opts.diagLog]
 * @param {number} [opts.heartbeatMs]
 * @param {number} [opts.gapConfirmMs]
 */
export function createWakeDetector(opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const setIntervalFn = typeof opts.setIntervalFn === 'function'
    ? opts.setIntervalFn
    : (fn, ms) => setInterval(fn, ms);
  const clearIntervalFn = typeof opts.clearIntervalFn === 'function'
    ? opts.clearIntervalFn
    : (h) => clearInterval(h);
  const onWake = typeof opts.onWake === 'function' ? opts.onWake : () => {};
  const diagLog = typeof opts.diagLog === 'function' ? opts.diagLog : () => {};
  const heartbeatMs = Number(opts.heartbeatMs) > 0 ? Number(opts.heartbeatMs) : WAKE_HEARTBEAT_MS;
  const gapConfirmMs = Number(opts.gapConfirmMs) > 0 ? Number(opts.gapConfirmMs) : WAKE_GAP_CONFIRM_MS;

  let lastBeat = now();
  let timer = null;
  /** 'suspend' 事件来过没有。只用来给日志补一句「睡前确实收到过通知」，
   *  不作为判据 —— 判据只认时间跳变（见文件头）。 */
  let sleeping = false;

  function beat() { lastBeat = now(); }

  function start() {
    if (timer) return;
    lastBeat = now();
    timer = setIntervalFn(beat, heartbeatMs);
    /* unref：别因为一个心跳把进程吊着不退出 */
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function stop() {
    if (!timer) return;
    try { clearIntervalFn(timer); } catch {}
    timer = null;
  }

  /** powerMonitor 'suspend'：记一笔，然后把基准拨到睡前这一刻。 */
  function onSuspend() {
    sleeping = true;
    lastBeat = now();
    diagLog('wake-suspend', '系统要睡了');
  }

  /**
   * powerMonitor 'resume'：**先做时间跳变二次确认**。
   * 假唤醒（锁屏解锁、显示器重新点亮）时间只走了几秒 → 忽略，不续跑。
   * @returns {boolean} 是否判定为真唤醒
   */
  function onResume() {
    const gapMs = Math.max(0, now() - lastBeat);
    const wasSleeping = sleeping;
    sleeping = false;
    lastBeat = now();
    if (gapMs < gapConfirmMs) {
      diagLog('wake-ignore:fake-resume',
        'resume 事件来了但时间没跳变（' + gapMs + 'ms < ' + gapConfirmMs + 'ms）'
        + (wasSleeping ? '，按锁屏/假唤醒忽略' : ''));
      return false;
    }
    diagLog('wake-detected',
      '时间跳变 ' + Math.round(gapMs / 1000) + 's（心跳断了这么久）'
      + (wasSleeping ? '，睡前收到过 suspend' : '，没收到 suspend 但时间确实跳了'));
    try { onWake({ gapMs }); } catch (e) { diagLog('wake-callback-error', String(e && e.message ? e.message : e)); }
    return true;
  }

  return {
    start,
    stop,
    beat,
    onSuspend,
    onResume,
    /** 给门禁 / 排障看内部状态 */
    state: () => ({ lastBeat, sleeping, running: Boolean(timer) }),
  };
}

/** 从一轮的直播缓存里找「最后一次有动静」的时刻。
 *  事件不一定都带 at（小鲸那条就不带），所以从尾部往前找第一个带 at 的。 */
function lastEventAtOf(turn, live) {
  let last = Number(turn && turn.startedAt) || 0;
  const evs = live && Array.isArray(live.events) ? live.events : null;
  if (!evs || !evs.length) return last;
  for (let i = evs.length - 1; i >= 0 && i >= evs.length - 200; i -= 1) {
    const a = Number(evs[i] && evs[i].at);
    if (Number.isFinite(a) && a > 0) {
      if (a > last) last = a;
      break;
    }
  }
  return last;
}

/** 会话里最后一段 assistant 正文 —— 交给 resume 路径当「你当时正说到」。 */
function lastAssistantTextOf(session) {
  const msgs = session && Array.isArray(session.messages) ? session.messages : [];
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m && m.role === 'assistant') {
      const t = String(m.content || '').trim();
      if (t) return t;
    }
  }
  return '';
}

/**
 * 唤醒续跑器。所有依赖由 server.mjs 注入，便于单测。
 *
 * @param {object} deps
 * @param {Map} deps.runningTurns
 * @param {Map} deps.liveLogs
 * @param {(sid:string) => object|null} deps.getSession
 * @param {Function} deps.markInterrupted
 * @param {(sid:string) => Promise<any>} deps.resumeInterruptedTurn
 * @param {(baseURL?:string) => Promise<object>} deps.refreshProbe
 * @param {() => object} deps.activeEndpoint
 * @param {(tag:string, msg?:string) => void} [deps.diagLog]
 * @param {(ms:number) => Promise<void>} [deps.sleep]
 * @param {() => number} [deps.now]
 * @param {object} [deps.env]
 */
export function createWakeResumer(deps = {}) {
  /* 依赖全部从 deps 解构出来（写成一行：scripts/check-identifiers.mjs 的
   * 「声明收集」认单行解构，多行会被它误报成未定义标识符）。 */
  const { runningTurns, liveLogs, getSession, markInterrupted, resumeInterruptedTurn, refreshProbe, activeEndpoint } = deps;
  const diagLog = typeof deps.diagLog === 'function' ? deps.diagLog : () => {};
  const sleep = typeof deps.sleep === 'function'
    ? deps.sleep
    : (ms) => new Promise((r) => setTimeout(r, ms));
  const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
  const env = deps.env || process.env;

  /** 同一时间只跑一次：两次 resume 事件挨得很近时别叠着来。 */
  let busy = false;

  /**
   * 探活 + 退避。
   * 醒来那一刻网络经常还没回来（Wi-Fi 重连要几秒），这时候直接续跑，
   * 就是一连串「连接一直断」。所以先探，探不通按 5s/15s/45s 退避，最多 3 次。
   */
  async function probeWithBackoff() {
    let baseURL = '';
    try {
      const ep = activeEndpoint && activeEndpoint();
      baseURL = String((ep && ep.baseURL) || '');
    } catch {}
    let last = null;
    for (let attempt = 0; attempt <= WAKE_BACKOFF_MS.length; attempt += 1) {
      try {
        last = await refreshProbe(baseURL);
      } catch (e) {
        last = { ok: false, reason: String(e && e.message ? e.message : e) };
      }
      if (last && last.ok) return { ok: true, attempts: attempt + 1, probe: last };
      if (attempt < WAKE_BACKOFF_MS.length) {
        diagLog('wake-resume',
          '网络还没回来，第 ' + (attempt + 1) + ' 次退避 ' + WAKE_BACKOFF_MS[attempt] + 'ms'
          + (last && last.reason ? '（' + last.reason + '）' : ''));
        await sleep(WAKE_BACKOFF_MS[attempt]);
      }
    }
    return { ok: false, attempts: WAKE_BACKOFF_MS.length + 1, probe: last };
  }

  /**
   * 扫一遍「标记 running」的会话，挑出睡死的。
   * 判据（三条都要）：① 登记还在、没被 abort；② 没有活的流（最近不在吐事件）；
   * ③ 超过阈值没新事件。
   */
  function scanSleepDead(stallMs, nowMs) {
    const dead = [];
    const alive = [];
    if (!runningTurns || typeof runningTurns.entries !== 'function') return { dead, alive };
    for (const [sid, turn] of runningTurns.entries()) {
      const live = liveLogs && typeof liveLogs.get === 'function' ? liveLogs.get(sid) : null;
      const aborted = !!(turn && turn.ac && turn.ac.signal && turn.ac.signal.aborted);
      if (aborted) { alive.push({ sessionId: sid, why: 'aborted' }); continue; }
      const last = lastEventAtOf(turn, live);
      const idleMs = Math.max(0, nowMs - last);
      /* 「活的流」：直播缓存没关，而且刚刚还在吐事件 —— 说明这一轮真的还在动，别碰。 */
      const streamAlive = !!(live && live.done !== true && idleMs <= stallMs);
      if (streamAlive) { alive.push({ sessionId: sid, why: 'stream-alive', idleMs }); continue; }
      if (idleMs > stallMs) { dead.push({ sessionId: sid, idleMs }); continue; }
      alive.push({ sessionId: sid, why: 'idle-but-fresh', idleMs });
    }
    return { dead, alive };
  }

  /**
   * 醒来后的主流程。info.gapMs 只是记日志用（判定已在 detector 里做过）。
   */
  async function onWake(info = {}) {
    if (busy) {
      diagLog('wake-skip:busy', '上一次唤醒续跑还没收尾，这次不叠着来');
      return { ok: false, reason: 'busy' };
    }
    busy = true;
    try {
      const stallMs = wakeStallMs(env);
      diagLog('wake-enter', 'gapMs=' + (Number(info && info.gapMs) || 0) + ' stallMs=' + stallMs);

      /* ① 先探活：网没回来之前，续跑只会刷一串「连接一直断」。 */
      const probe = await probeWithBackoff();
      if (!probe.ok) {
        diagLog('wake-resume-skip:offline',
          '退避 ' + WAKE_BACKOFF_MS.length + ' 次还是连不上模型地址，这次不续跑');
        return { ok: false, reason: 'offline', attempts: probe.attempts };
      }
      diagLog('wake-probe-ok', '第 ' + probe.attempts + ' 次探通');

      /* ② 扫睡死的会话。 */
      const { dead, alive } = scanSleepDead(stallMs, now());
      if (!dead.length) {
        diagLog('wake-resume-skip:no-dead',
          '没有睡死的轮次（活着 ' + alive.length + ' 条）');
        return { ok: true, resumed: [], alive };
      }
      diagLog('wake-scan',
        '睡死 ' + dead.length + ' 条：'
        + dead.map((d) => d.sessionId + '(' + Math.round(d.idleMs / 1000) + 's)').join(', '));

      /* ③ 一条条接回来 —— 走的是**已有的** resumeInterruptedTurn，
       *    也就是开机续跑那条路（diag 里会看到 resume-enter）。
       *    不能直接调：它第一道闸就是「这个会话正在跑就不插队」，
       *    而睡死的那一轮恰恰还挂在 runningTurns 里 —— 所以先把它掐掉、销账。 */
      const resumed = [];
      for (const d of dead) {
        const sid = d.sessionId;
        const turn = runningTurns.get(sid);
        try { if (turn && turn.ac && typeof turn.ac.abort === 'function') turn.ac.abort(); } catch {}
        try { runningTurns.delete(sid); } catch {}
        try { diagLog('wake-kill-stale', sid + ' 静了 ' + Math.round(d.idleMs / 1000) + 's，掐掉残骸'); } catch {}

        /* 续跑路径只认 resume.json 里的账，先记一笔（跟退出/崩溃记的是同一本账）。 */
        let session = null;
        try { session = getSession ? getSession(sid) : null; } catch {}
        try {
          markInterrupted({
            sessionId: sid,
            text: lastAssistantTextOf(session),
            reason: '睡眠/休眠醒来，这一轮的连接断了',
            intent: 'continue',
            autoResume: true,
          });
        } catch (e) {
          diagLog('wake-mark-fail', sid + ' ' + String(e && e.message ? e.message : e));
          continue;
        }
        try {
          await resumeInterruptedTurn(sid);
          resumed.push(sid);
          diagLog('wake-resume-go', sid);
        } catch (e) {
          diagLog('wake-resume-fail', sid + ' ' + String(e && e.message ? e.message : e));
        }
      }
      return { ok: true, resumed, alive };
    } finally {
      busy = false;
    }
  }

  return { onWake, probeWithBackoff, scanSleepDead };
}
