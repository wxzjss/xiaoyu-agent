/**
 * 【整轮空闲看门狗已整道拆除】反向守门禁（1.1.111）
 *
 * 旧版守两件事：看门狗按整轮静默掐轮（TURN_IDLE_MAX_MS 12 分钟 + 等模型/等工具两档，
 * 旧行为用例全测它本身会掐）、2026-11-12 起停用空壳留着可重启用。
 * 主人实测看门狗误杀长思考（llm 心跳续命、字节不流就被外刀掐上节拍），且
 * repeat-guard 同样误拦正常轮询——判空转的标准不可靠，两者于 1.1.111 整道拆除：
 * turn-watchdog.mjs 模块、TURN_IDLE_MAX_MS 常量、server 挂载全部删净。
 *
 * 本门禁改守：
 *   · turn-watchdog.mjs 模块文件不存在、server 静态代码无 createTurnWatchdog/
 *     __xyTurnWatchdog/watchdog-disabled，deadline.mjs 无 TURN_IDLE_MAX_MS 导出；
 *   · 真卡死兜底保留：LLM_IDLE_MS 8 分钟 / TOOL_MAX_MS 30 分钟不变；
 *   · 错误驱动自动接回本体保留（scheduleStuckRetry 定义在，详见 check-stuck-autoresume）；
 *   · 续跑轮事件接 send 三条原样保留（与看门狗无关，防回潮误删）。
 */
import { makeChecker } from './_harness_util.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* 【2026-11-16 修】原来直接用相对路径 'src/server.mjs'，从 scripts/ 里跑
 * 就变成 scripts/src/server.mjs（多一层）直接 ENOENT。改成按本文件位置算根。 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const t = makeChecker('harness / 整轮空闲看门狗已整道拆除（反向守）');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
const server = strip(fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8'));
const dl = strip(fs.readFileSync(path.join(ROOT, 'src', 'deadline.mjs'), 'utf8'));
const idx = strip(fs.readFileSync(path.join(ROOT, 'src', 'harness', 'index.mjs'), 'utf8'));

// ── 1. 反向守：看门狗整道已删 ────────────────────────────────────
t.ok('turn-watchdog.mjs 模块文件已不存在', !fs.existsSync(path.join(ROOT, 'src', 'harness', 'turn-watchdog.mjs')));
t.ok('server 静态代码无 createTurnWatchdog 接线', !/createTurnWatchdog/.test(server));
t.ok('server 静态代码无 __xyTurnWatchdog 挂载', !/__xyTurnWatchdog/.test(server));
t.ok('server 静态代码无 watchdog-disabled 停用空壳', !/watchdog-disabled/.test(server));
t.ok('deadline.mjs 已无 TURN_IDLE_MAX_MS 导出', !/export const TURN_IDLE_MAX_MS/.test(dl));
t.ok('server 静态代码不再引用 TURN_IDLE_MAX_MS', !/TURN_IDLE_MAX_MS/.test(server));
t.ok('harness/index.mjs 静态代码不再导出 turn-watchdog', !/turn-watchdog/.test(idx));

// ── 2. 真卡死兜底保留：等模型 8 分钟 / 单工具 30 分钟 ──────────
/* 依据（2026-11-11 真机 diag.log）：上游静默 313 秒被旧 4 分钟尺子掐，
 * 那一轮其实在正常干活——推理模型+网关缓冲，5 分钟不吐字是常态。
 * 8 分钟给足长思考余量，又不是无限等；单工具 30 分钟不变。 */
t.ok('LLM_IDLE_MS 默认 8 分钟（推理模型+网关缓冲，5 分钟不吐字仍属正常）',
  /LLM_IDLE_MS = msOr\([^)]*8 \* 60 \* 1000/.test(dl));
t.ok('TOOL_MAX_MS 默认 30 分钟', /TOOL_MAX_MS = msOr\([^)]*30 \* 60 \* 1000/.test(dl));

// ── 3. 错误驱动自动接回本体保留（scheduleStuckRetry 不随看门狗删） ──
t.ok('scheduleStuckRetry 本体仍在', /function scheduleStuckRetry\(sid, info = \{\}\)/.test(server));

// ── 4. 续跑轮不许把事件吞掉（原有三条，与看门狗无关，原样保留） ──
/* 判据认「续跑轮」这个函数体：它后面紧接着 repairHistory(history)。
 * 不能写「全文件不许有 onEvent: () => {}」——别的路径（小鲸、子智能体）
 * 有意用空回调，一刀切会冤枉它们。 */
/* 【2026-11-16 修】判据只认死一种写法会冤枉重构：现在续跑轮是
 * `onEvent: (ev) => { _onResumeEvent(ev); }`，而 _onResumeEvent 函数体第一行
 * 就是 `try { send(ev); } catch {}`（还顺手记草稿）。两种写法都算接上了。 */
const serverSrc = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
const _sendDirect = /onEvent: \(ev\) => \{ try \{ send\(ev\); \} catch \{\} \},[\s\S]{0,120}repairHistory\(history\)/.test(serverSrc);
const _sendViaResume = /onEvent: \(ev\) => \{ _onResumeEvent\(ev\); \},[\s\S]{0,120}repairHistory\(history\)/.test(serverSrc)
  && /const _onResumeEvent = \(ev\) => \{\s*try \{ send\(ev\); \} catch \{\}/.test(serverSrc);
t.ok('续跑轮的事件接上了 send（不是空的 onEvent）', _sendDirect || _sendViaResume);
/* 【2026-11-08 补】光把 onEvent 改成 send 是不够的：
 * send 只在 /api/chat 和 startQueuedTurn 里局部定义，续跑函数里调它会抛
 * ReferenceError 被吞掉，事件照样全丢。必须连 live 和局部 send 一起补齐。 */
t.ok('续跑轮有自己的 live（事件要有地方落）',
  /runningTurns\.set\(sessionId, turn\);[\s\S]{0,900}const live = openLiveForQueuedTurn\(sessionId\)/.test(serverSrc));
t.ok('续跑轮有自己的局部 send（不是引用别人作用域的）',
  /const live = openLiveForQueuedTurn\(sessionId\);\s*\n\s*const send = \(ev\) =>/.test(serverSrc));

t.done();
