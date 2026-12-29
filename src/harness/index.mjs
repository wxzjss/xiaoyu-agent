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
/* 【2026-11-27 恢复】前缀稳定性审计 + schema 开销粗估（P2-1/P2-2）。 */
export * from './prefix-audit.mjs';
/* 【2026-11-27 恢复】工具失败三类码（TIMEOUT/ABORTED/FAILED）—— agent 超时分支要用。 */
export * from './tool-error.mjs';
/* 【2026-12-27 删·空转自动停（第三次）】按主人判定「还是会误检测」整道撤掉：模块文件与这行导出已删。
 * 【1.1.111 删·重复守卫与整轮看门狗】主人实测正常轮询被 repeat-guard 三规则连环拦单次、
 * 转述成「操作额度用光」，判定判空转的标准不可靠，整道拆掉：repeat-guard.mjs 与
 * turn-watchdog.mjs 两个模块连同导出全删，永不拦工具、永不自动停轮。
 * 真卡死由单工具 30 分钟（TOOL_MAX_MS）、等模型 8 分钟（LLM_IDLE_MS）、整轮 3 小时时间闸兜底。 */
