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
/* 【1.1.69 全面重做】重复调用检测 —— agent 主循环要调它。
 * 单本账 + 三规则 + 统一拦单次（checkBeforeCall / noteResult），整轮不终止、永不自动停轮。 */
export * from './repeat-guard.mjs';
/* 【2026-11-27 恢复】前缀稳定性审计 + schema 开销粗估（P2-1/P2-2）。 */
export * from './prefix-audit.mjs';
/* 【2026-11-27 恢复】工具失败三类码（TIMEOUT/ABORTED/FAILED）—— agent 超时分支要用。 */
export * from './tool-error.mjs';
/* 【2026-12-27 删·空转自动停（第三次）】按主人判定「还是会误检测」整道撤掉：模块文件与这行导出已删。
 * 只留 repeat-guard 一道（1.1.69 重做：单本账 + 三规则，统一拦单次），永不自动停轮。 */
