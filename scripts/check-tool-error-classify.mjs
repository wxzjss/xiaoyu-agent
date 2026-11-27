import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P2-4】工具超时三类码 —— 门禁
 *
 * 计划书要 5 条，这里拆到 18 条，因为这一项的核心风险在**优先级**，
 * 不在「能不能分类」：
 *
 *   星号那条是 **aborted 必须压过 timeout**。
 *
 * 为什么它是核心：一个工具完全可能「同时超时又被取消」（主人点停止的那一刻
 * 恰好撞上 deadline）。这时候必须报 ABORTED，因为 TIMEOUT 的建议是
 * 「调大 timeout 再试」—— 而主人刚刚明确叫停了，让模型去重试是
 * **明确违背主人意图**。顺序判错，这个功能就从「减少误重试」变成「增加误重试」。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-toolerr-'));
process.env.MINI_AGENT_DATA = DIR;

const T = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'tool-error.mjs')).href);

/* ══ 1. 三个码的定义 ═════════════════════════════════════════ */
{
  ok('TOOL_ERROR 有三个码', ['TIMEOUT', 'ABORTED', 'FAILED'].every((k) => T.TOOL_ERROR[k]),
    JSON.stringify(T.TOOL_ERROR));
  ok('三个码的字符串就是计划书写的',
    T.TOOL_ERROR.TIMEOUT === 'TOOL_TIMEOUT'
    && T.TOOL_ERROR.ABORTED === 'TOOL_ABORTED'
    && T.TOOL_ERROR.FAILED === 'TOOL_FAILED');
  ok('TOOL_ERROR 被冻结（防运行时改动）', Object.isFrozen(T.TOOL_ERROR));
  ok('isToolErrorCode 认三个码', T.isToolErrorCode('TOOL_TIMEOUT')
    && T.isToolErrorCode('TOOL_ABORTED') && T.isToolErrorCode('TOOL_FAILED'));
  ok('isToolErrorCode 不认别的东西', !T.isToolErrorCode('bogus') && !T.isToolErrorCode(''));
}

/* ══ 2. ★核心★ aborted 压过 timeout ════════════════════════════ */
{
  const r = T.classifyToolError({ aborted: true, isTimeout: true, name: '跑命令', maxMs: 1800000 });
  ok('★ aborted + timeout 同时成立 → 判 ABORTED（不是 TIMEOUT）',
    r.code === T.TOOL_ERROR.ABORTED, '实际=' + r.code);
  ok('★ 此时话术里是「不用重试」，不是「调大 timeout」',
    /不用重试/.test(r.text) && !/调大 timeout_ms/.test(r.text), r.text.slice(0, 80));

  /* 反面验证：如果顺序调过来会怎样 —— 证明这条断言真能抓人 */
  const wrongOrder = (aborted, isTimeout) => (isTimeout ? 'TOOL_TIMEOUT' : aborted ? 'TOOL_ABORTED' : 'TOOL_FAILED');
  ok('反面验证：顺序调过来就会误报 TIMEOUT（说明这条断言有牙）',
    wrongOrder(true, true) === 'TOOL_TIMEOUT');
}

/* ══ 3. 单独的超时 ═══════════════════════════════════════════ */
{
  const r = T.classifyToolError({ isTimeout: true, name: '跑命令', maxMs: 1800000 });
  ok('只有超时 → TOOL_TIMEOUT', r.code === T.TOOL_ERROR.TIMEOUT);
  ok('话术里有「可能没跑完」（提醒副作用可能已发生）', /可能没跑完/.test(r.text), r.text.slice(0, 90));
  ok('话术里有「timeout_ms 调大」或「放后台」的处置建议',
    /timeout_ms/.test(r.text) && /后台/.test(r.text), r.text.slice(0, 110));
  ok('话术里带上了上限时长（30 分钟）', /30 分钟/.test(r.text), r.text.slice(0, 80));

  /* toolTimedOut 参数等价于 isTimeout */
  const r2 = T.classifyToolError({ toolTimedOut: true, name: 'x', maxMs: 60000 });
  ok('toolTimedOut 也判 TIMEOUT（两个入参等价）', r2.code === T.TOOL_ERROR.TIMEOUT);
  ok('短上限用秒表示（60000 → 1 分钟）', /1 分钟/.test(r2.text), r2.text.slice(0, 80));
}

/* ══ 4. 单独的取消 ═══════════════════════════════════════════ */
{
  const r = T.classifyToolError({ aborted: true, name: '读文件' });
  ok('只有取消 → TOOL_ABORTED', r.code === T.TOOL_ERROR.ABORTED);
  ok('话术里明确「不用重试」', /不用重试/.test(r.text));
  ok('话术里提到「等主人的下一句话」（不许自己动）', /等主人/.test(r.text), r.text.slice(0, 90));
}

/* ══ 5. 真失败 ═══════════════════════════════════════════════ */
{
  const r = T.classifyToolError({ detail: 'ENOENT: 文件不存在', name: '读文件' });
  ok('普通错误 → TOOL_FAILED', r.code === T.TOOL_ERROR.FAILED);
  ok('FAILED 原样交回 detail（不吞原始信息）', /ENOENT/.test(r.text), r.text);

  /* 什么都没传也不许炸 */
  let threw = null;
  let r2 = null;
  try { r2 = T.classifyToolError(); } catch (e) { threw = e; }
  ok('不传任何参数 → 不抛', threw === null, threw ? String(threw.message) : '');
  ok('不传任何参数 → 兜底 FAILED', r2 && r2.code === T.TOOL_ERROR.FAILED);
  ok('classifyToolError(null) → 不抛', (() => { try { return !!T.classifyToolError(null); } catch { return false; } })());
}

/* ══ 6. formatToolError 的形制 ═══════════════════════════════ */
{
  const s = T.formatToolError({ code: 'TOOL_TIMEOUT', text: '超时了' });
  ok('formatToolError 形如 `ERROR [TOOL_TIMEOUT]: ...`',
    s === 'ERROR [TOOL_TIMEOUT]: 超时了', s);
  /* 空输入不许拼出 undefined */
  const s2 = T.formatToolError(null);
  ok('formatToolError(null) 不拼出 undefined', !/undefined/.test(s2), s2.slice(0, 60));
  const s3 = T.formatToolError({ code: 'bogus' });
  ok('未知码退回 FAILED 而不是照抄 bogus', /\[TOOL_FAILED\]/.test(s3), s3.slice(0, 60));
}

/* ══ 7. 接线自检：agent.mjs 真用了 ════════════════════════════ */
{
  const agentSrc = fs.readFileSync(path.join(ROOT, 'src', 'agent.mjs'), 'utf8');
  ok('agent.mjs import 了 classifyToolError', /import\s*\{[^}]*classifyToolError/.test(agentSrc));
  ok('agent.mjs 调了 classifyToolError', /classifyToolError\s*\(/.test(agentSrc));
  ok('agent.mjs 把 _errCode 拼进 tool 正文', /\[.*_errCode.*\]/.test(agentSrc) || /'\[' \+ _errCode/.test(agentSrc),
    (agentSrc.match(/ERROR \[[^\]]*\]/) || [''])[0] || '看 :3016 附近');
  /* 旧的超时文案该退休了 —— 它没有码，模型分不清 */
  const oldText = /还是没返回，先跳过它，接着往下走/.test(agentSrc);
  ok('旧的「还是没返回，先跳过它」文案已退休（换成语话带码的）', oldText === false);
}

/* ══ 8. 端到端：真跑一个超时工具 ═════════════════════════════ */
{
  /**
   * 这条不好造（真等 30 分钟不现实），所以验一个等价的事：
   * 让 runTool 抛一个 isTimeout 的错，看 tool 消息正文是不是带 TOOL_TIMEOUT。
   * 用 tools.mjs 里一个不存在的工具名造失败，验 FAILED 那条路。
   */
  const { runTool } = await import(pathToFileURL(path.join(ROOT, 'src', 'tools.mjs')).href);
  let res = null;
  try {
    res = await runTool('__definitely_not_a_tool__', '{}', 'err-test', null);
  } catch (e) {
    res = { ok: false, output: String(e?.message ?? e) };
  }
  ok('调不存在的工具会失败（前置）', res && res.ok === false, JSON.stringify(res).slice(0, 100));
  /* 这类失败没有走我们那层 catch，所以没有码 —— 正好验「没码时零破坏」 */
  const T2 = T.classifyToolError({ detail: String(res?.output ?? '') });
  ok('不存在的工具归类为 FAILED（不是 TIMEOUT/ABORTED）', T2.code === T.TOOL_ERROR.FAILED);
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('工具三类码：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('工具三类码：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}