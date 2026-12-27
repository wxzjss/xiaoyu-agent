/**
 * Harness 统一出口。
 *
 * src/agent.mjs 只需要 import 这一处，不必关心底下六个模块怎么摆。
 * 六个模块的职责：
 *   tool-spec      能不能并行（单一真相）
 *   tool-protocol  调用怎么累积（增量 / 幂等 / 不丢批）
 *   scheduler      按依赖图分层执行
 *   recovery       失败分类与重试预算
 *   context-budget 真实 usage 驱动的预算（纯函数、无副作用）
 *   telemetry      每轮指标
 */

export * from './tool-spec.mjs';
export * from './tool-protocol.mjs';
export * from './scheduler.mjs';
export * from './recovery.mjs';
export * from './context-budget.mjs';
export * from './telemetry.mjs';
export * from './exec-shell.mjs';
export * from './turn-watchdog.mjs';
/* 【2026-11-27 恢复】重复调用检测（只建议不否决）—— agent 主循环要调它。 */
export * from './repeat-guard.mjs';
/* 【2026-11-27 恢复】前缀稳定性审计 + schema 开销粗估（P2-1/P2-2）。 */
export * from './prefix-audit.mjs';
/* 【2026-11-27 恢复】工具失败三类码（TIMEOUT/ABORTED/FAILED）—— agent 超时分支要用。 */
export * from './tool-error.mjs';
/* 【2026-12-27 按主人新口径加回·空转自动停v2】长时间多次读同一文件、或连续多次说一样的话 → 先提醒写文件自证，多次提醒无果自动停（判据见文件头；旧版「25圈/10分钟无进展」那套不恢复）。 */
export * from './idle-stop.mjs';
