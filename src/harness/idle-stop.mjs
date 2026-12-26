/**
 * 【2026-12-26 加·空转自动停】
 *
 * 主人原话：「我希望小鱼Agent电脑版，如果空转就自动停止并提示我」。
 *
 * 背景：【裙摆鱼】那一轮（smy2hl9xqiqak）从 09:51 转到 10:45 没收尾 ——
 * 714 次工具调用（read_file 282、list_dir 86 …），助手正文一个字没出，
 * 写类工具 0 次。时间闸 TURN_WALL_LIMIT_MS 默认 3 小时，等于没有刹车。
 *
 * 所以这里补一把「空转闸」：
 *   · 有进展（写类工具成功、或这一圈真的回了正文）→ 计时/计圈清零；
 *   · 连续 ≥ maxRounds 圈 且 距上次进展 ≥ maxMs → 判空转，调用方刹停并提示主人；
 *   · 两个条件必须同时满足 —— 只满足一个不刹（宁可多转一会儿，也别误停真干活）。
 *
 * 阈值可用环境变量调：
 *   IDLE_STOP_MINUTES  默认 10（设为 0 = 关掉这道闸）
 *   IDLE_STOP_ROUNDS   默认 20
 *
 * 纯状态机 + 纯函数，不碰磁盘/网络；门禁 scripts/check-idle-stop.mjs 直接测真模块。
 */

/** 成功执行就算「真动手了」的工具（写盘 / 产出文件 / 写知识）。只读类不算。 */
export const IDLE_WRITE_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'str_replace', 'create_file',
  'send_file', 'know_add', 'knowledge_save',
]);

export const IDLE_STOP_DEFAULT_MINUTES = 10;
export const IDLE_STOP_DEFAULT_ROUNDS = 20;

/** 从环境变量读阈值；非法/缺省回默认。 */
export function idleStopConfig(env = process.env) {
  const m = Number(String(env?.IDLE_STOP_MINUTES ?? '').trim());
  const r = Number(String(env?.IDLE_STOP_ROUNDS ?? '').trim());
  const maxMinutes = Number.isFinite(m) && m >= 0 && String(env?.IDLE_STOP_MINUTES ?? '').trim() !== ''
    ? m
    : IDLE_STOP_DEFAULT_MINUTES;
  const maxRounds = Number.isFinite(r) && r > 0
    ? Math.floor(r)
    : IDLE_STOP_DEFAULT_ROUNDS;
  return { enabled: maxMinutes > 0, maxMs: maxMinutes * 60 * 1000, maxRounds };
}

/**
 * 建一个「这一轮」的空转守卫。
 * @param {{maxMs?: number, maxRounds?: number, now?: () => number}} opts
 */
export function createIdleGuard({ maxMs = IDLE_STOP_DEFAULT_MINUTES * 60 * 1000, maxRounds = IDLE_STOP_DEFAULT_ROUNDS, now = () => Date.now() } = {}) {
  let since = now();
  let rounds = 0;
  let toolCalls = 0;
  let lastProgress = 'start';
  return {
    /** 有进展：计时与计圈清零。 */
    progress(kind) {
      since = now();
      rounds = 0;
      if (kind) lastProgress = String(kind);
    },
    /** 记一次工具调用（只用于提示里的数字）。 */
    noteTool() { toolCalls += 1; },
    /** 每次进入新一圈（round > 0）调一次。 */
    beginRound() { rounds += 1; return rounds; },
    /** 够不够刹停；够就返回信息，不够返回 null。 */
    check() {
      if (!(maxMs > 0) || !(maxRounds > 0)) return null;
      const elapsedMs = now() - since;
      if (rounds >= maxRounds && elapsedMs >= maxMs) {
        return {
          rounds,
          toolCalls,
          elapsedMs,
          minutes: Math.max(1, Math.round(elapsedMs / 60000)),
          lastProgress,
        };
      }
      return null;
    },
    snapshot() { return { rounds, toolCalls, elapsedMs: now() - since, lastProgress }; },
  };
}

/** 刹停时给主人看的提示（顺手当 assistant 落盘，下一轮她也知道自己是被空转闸停的）。 */
export function buildIdleStopNote(info) {
  const i = info || {};
  return '这一轮我原地转了一阵子：连续 ' + Number(i.rounds || 0) + ' 圈、约 ' + Number(i.minutes || 0)
    + ' 分钟都没写出东西、也没回你话（工具调了 ' + Number(i.toolCalls || 0) + ' 次）。'
    + '判断是空转，自动停在这儿了 —— 不是干完了，是怕再转下去白花钱。'
    + '你回我一句「继续」或者告诉我该往哪走，我就接着来。';
}
