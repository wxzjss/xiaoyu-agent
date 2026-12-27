/**
 * 【P2-4 工具超时三类码】—— 2026-11-25
 *
 * ## 为什么需要这个
 *
 * 工具失败现在只有一句「失败了」，模型拿到之后完全分不清三种情况：
 *
 *   · **超时**：它可能还在跑（子进程没掐干净），调大 timeout_ms 或者改后台能解决
 *   · **被主人取消**：主人点了停止，**不该重试** —— 重试等于顶着主人的意思继续干
 *   · **真的失败**：参数写错、文件不存在、命令报错，该改参数重来
 *
 * 三种混成一句话的后果，实测过：
 *   · 主人点停止 → 工具返回「失败」→ 模型以为是自己写错了 → **重试一遍** →
 *     又跑了一次主人已经叫停的东西；
 *   · 真超时 → 模型以为是参数错 → 改参数重试 → 又等一个 30 分钟。
 *
 * 分类之后，模型拿到的错话术完全不同：
 *   TOOL_TIMEOUT → 「可能没跑完，调大 timeout_ms 或者改成后台跑」
 *   TOOL_ABORTED → 「主人点了停止，不用重试」
 *   TOOL_FAILED  → 原样的错误正文
 *
 * ## 优先级（这条最要紧）
 *
 * **`signal.aborted` 优先于一切。**
 *
 * 一个工具可能同时「超时」又「被取消」（主人点停止的那一刻恰好撞上超时）。
 * 这时候必须报 ABORTED —— 因为超时的处置建议是「调大 timeout 再试」，
 * 而主人刚刚明确叫停了，让模型去重试是**明确违背主人意图**。
 * 判据顺序错了，这条就白做。
 *
 * ## 为什么不塞进 recovery.mjs
 *
 * `recovery.mjs` 的 `FAILURE_KIND` 分类的是**模型调用**的失败（断流/429/上下文溢出），
 * 决定「这一轮要不要重连、要不要压、要不要交给新会话」。
 * 工具失败决定的是「模型下一步该怎么改」，决策主体完全不同，塞一起必然串味。
 */

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

/** 三类码（导出成常量，别在调用方散写字符串） */
export const TOOL_ERROR = Object.freeze({
  TIMEOUT: 'TOOL_TIMEOUT',
  ABORTED: 'TOOL_ABORTED',
  FAILED: 'TOOL_FAILED',
});

/** 三类码的集合，给「是不是工具错误码」用 */
const CODES = new Set(Object.values(TOOL_ERROR));

/**
 * 【2026-11-25 加·P1-8】哪些失败**重试没用**，必须直接换路。
 *
 * 为什么需要它：主人要求「允许她抄近道、耍小聪明，只要最终能完成任务」，
 * 而抄近道的第一步是**认出「这条路根本不通」**。可代码现在给模型的所有失败
 * 都是同一句「ERROR: xxx」，它分不出「等一下就好」和「再试一万次也一样」。
 *
 * 判据来自业内通行做法（Cline SDK / AWS 重试指南都明确列出来）：
 * 参数错、文件不存在、权限不足、命令不存在 —— 这类**确定性失败**重试无意义，
 * 原样重试只是把一次错误变成三次。
 *
 * 注意这是**建议**，不是闸：我们只把它写进给模型看的文案里（以及返回的 retryable 字段），
 * 不否决任何调用 —— 卡住的时候最怕把工具闸掉，这条底线不能破。
 */
const FATAL_PATTERNS = [
  /ENOENT/i,                        // 文件/目录不存在
  /not found|command not found|不是内部或外部命令/i,  // 命令不存在
  /EACCES|EPERM|permission denied|拒绝访问|权限不足/i, // 权限
  /unknown tool|no such tool/i,     // 工具名写错
  /EISDIR|ENOTDIR/i,                // 路径类型错（该给文件给了目录）
  /is not a function|undefined is not/i,
  /参数|arguments?\s+(is\s+)?invalid|invalid\s+argument/i,
];

/**
 * 这次失败到底是「等一下可能好」还是「再试也没用」。
 *
 * @param {string} detail 原始错误正文
 * @returns {boolean} true = 重试可能有用；false = 确定性失败，该换路
 */
export function isRetryableError(detail) {
  const s = String(detail || '');
  if (!s) return true;                    // 没信息就别乱判，按可重试处理
  if (FATAL_PATTERNS.some((re) => re.test(s))) return false;
  return true;
}

/** 是不是我们发出去的三种码之一 */
export function isToolErrorCode(code) {
  return CODES.has(String(code || ''));
}

/**
 * 给模型看的话术。
 *
 * **每一句都要说清「下一步怎么办」**，不能只说「失败了」——
 * 模型拿到一句没有行动指引的错，只会原地重试。
 *
 * @param {string} code 三类码之一
 * @param {object} [ctx] { name, maxMs, detail }
 * @returns {string}
 */
export function toolErrorText(code, ctx = {}) {
  const name = String(ctx.name || '这个工具');
  const maxMs = Number(ctx.maxMs) || 0;
  const pretty = maxMs >= 60000
    ? Math.round(maxMs / 60000) + ' 分钟'
    : Math.round(maxMs / 1000) + ' 秒';

  switch (String(code || '')) {
    case TOOL_ERROR.TIMEOUT:
      /* 「可能没跑完」这半句很重要：它提醒模型外部副作用可能**已经发生了**，
       * 别当成什么都没做就直接重发（比如一个 rm、一次写入）。 */
      return '「' + name + '」超过 ' + (pretty || '上限') + '还没返回（TOOL_TIMEOUT）。'
        + '它可能没跑完 —— 也可能是跑了但没来得及回话，别当成什么都没发生。'
        + '要接着试的话，把 timeout_ms 调大，或者改成放到后台去跑。';

    case TOOL_ERROR.ABORTED:
      /* 「不用重试」必须写死。这是三类里唯一**禁止重试**的一类 ——
       * 主人喊停就是不想它继续，模型自作主张重试是最坏的失败方式。 */
      return '「' + name + '」被主人点了停止（TOOL_ABORTED）。'
        + '不用重试，也别换个花样再来一次 —— 主人叫停了就是不想它继续。'
        + '等主人的下一句话再动。';

    case TOOL_ERROR.FAILED:
    default: {
      /* 兜底走 FAILED 而不是抛：分类函数不该成为新的失败点。
       * 原样把 detail 交回去，模型自己看正文判断怎么改。
       *
       * 【2026-11-25 加·P1-8】但要多说一句：这次失败**重试还有没有意义**。
       * 否则模型分不出「等一下再试」和「再试一万次也一样」，只能一律原样重试。
       * 这是「一根筋」最日常的形态 —— 不是它笨，是没人告诉它这条不通。 */
      const detail = String(ctx.detail || ('「' + name + '」没跑成（TOOL_FAILED）。'));
      if (!isRetryableError(detail)) {
        return detail
          + '\n\n（这条是**确定性失败**：改了参数也一样会挂（文件/命令不存在、权限不够、'
          + '参数类型错这类）。原样再试纯属浪费 —— 换个工具、换个路径，'
          + '或者确认一下这个东西到底存不存在，别重试第三次。）';
      }
      return detail;
    }
  }
}

/**
 * 给一次工具失败定性。
 *
 * @param {object} input
 * @param {boolean} [input.aborted]        这一轮/这个工具的信号是不是已经 aborted
 * @param {boolean} [input.isTimeout]      错误本身是不是超时（err.isTimeout / name==='TimeoutError'）
 * @param {boolean} [input.toolTimedOut]   是不是被我们那层 withTimeout 掐的（deadline 到期）
 * @param {string}  [input.detail]         原始错误正文（FAILED 时原样交回）
 * @returns {{code:string, text:string}}
 */
export function classifyToolError(input) {
  /**
   * 【别用默认参数挡 null】
   *
   * `function f(input = {})` 里的 `= {}` **只对 undefined 生效**，传 null 还是 null，
   * 解构 `const { aborted } = null` 当场 TypeError。
   * 第一版就是这么写的，被门禁抓出来（`classifyToolError(null)` 抛了）。
   * 我们这条链上的错误对象什么形态都见过，不能假设"一定是 object"。
   */
  const { aborted = false, isTimeout = false, toolTimedOut = false, detail = '', name = '', maxMs = 0 } =
    (input && typeof input === 'object') ? input : {};

  /**
   * ★★ 顺序就是优先级，别调换 ★★
   *
   * ① aborted 最高：主人叫停之后，一切处置建议都必须服从「别动」。
   *    哪怕同时超时了，也不能让模型去「调大 timeout 再试」。
   * ② 超时其次：工具自己没回来，这跟参数错是两回事。
   * ③ 其余一律 FAILED。
   */
  let code = TOOL_ERROR.FAILED;
  if (aborted) code = TOOL_ERROR.ABORTED;
  else if (isTimeout || toolTimedOut) code = TOOL_ERROR.TIMEOUT;

  return { code, text: toolErrorText(code, { name, maxMs, detail }) };
}

/**
 * 把分类结果拼成要喂给模型的那条 tool 消息正文。
 *
 * 为什么单独一个函数：`agent.mjs` 里那条 `ERROR: xxx` 的拼法有多处，
 * 拼法一旦各写一遍，哪天想加个前缀就得改四五处。
 *
 * @param {{code:string, text:string}} cls
 * @returns {string} 形如 `ERROR [TOOL_TIMEOUT]: ...`
 */
export function formatToolError(cls) {
  /**
   * 【未知码必须退回 FAILED，不能照抄】
   *
   * 第一版写的是 `cls.code || TOOL_ERROR.FAILED` —— 那只挡得住空串/undefined。
   * 传进来一个 `'bogus'` 就原样拼成 `ERROR [bogus]:`，模型看到一个自己没见过的码，
   * 比没有码更困惑（它会以为这是个新规则去猜）。
   * 所以这里改成白名单校验：不在三类里的一律按 FAILED。
   */
  const raw = String((cls && cls.code) || '');
  const code = isToolErrorCode(raw) ? raw : TOOL_ERROR.FAILED;
  const text = String((cls && cls.text) || toolErrorText(code));
  return 'ERROR [' + code + ']: ' + text;
}
/**
 * 【1.1.65 加·主观能动性】「连不上/服务没起来」类报错 → 补一句排查提示。
 *
 * 现场（鲸落修复鱼 2026-12-27）：Blender MCP 反复报
 *   Could not connect to Blender at localhost:9876. Make sure Blender is open...
 * 报错原文已经说清「Blender 没开/插件没跑」，她没查进程/端口，也没试着把
 * Blender 开起来，直接绕去本机命令行。根因不是不会，是没人把「先查再修」
 * 钉进这一条结果里——长上下文里提示词会被冲淡，贴着脸的一句最管用。
 *
 * 判据只认「连接/服务没起来」这一类，不扩大到 ENOENT 之类参数错：
 * 文件找不到补这句只会变成噪音（那种归 isRetryableError 的确定性失败）。
 * 纯函数，门禁用；绝不抛。
 *
 * @param {any} output 工具结果正文
 * @returns {string} 命中返回一段提示（带换行开头），不命中返回空串
 */
export function connectHintFor(output) {
  try {
    const s = typeof output === 'string' ? output : String(output ?? '');
    if (!s) return '';
    if (!/Could not connect|ECONNREFUSED|connection refused|connect.*timed? ?out|连接超时|连接失败|连不上|无法连接|拒绝连接|MCP server 启动失败|外部工具 server=|不可用（进程没起来/i.test(s)) return '';
    let hint = '\n\n（排查提示：先查清为什么——进程/服务有没有在跑、端口在不在听、插件/配置在不在、日志怎么说；'
      + '能自己启动/安装/修好的就修好再重试；修不了再换路或如实说清卡点。别只因「连不上/没装」就回做不到。）';
    /* 【1.1.67 加·Blender 专用短板】2026-12-27 实测她连调多次 MCP 都只绕路：
     * 报错里已写「Make sure Blender is open…」，她还是没去开 Blender，也没查进程。
     * 这里直接把「怎么弄」写死在提示里 —— 开着 GUI 才能起 9876，-b 模式不会起。 */
    if (/Blender|localhost:9876|9876/i.test(s)) {
      hint += '\n（Blender 专用：先确认 Blender **图形窗口**真的开着（-b / --factory-startup 后台模式不会起服务，也不算开着），'
        + '在 3D 视图侧栏 → MCP for Blender → Connect to MCP server 点连接；没有 Blender 进程就先把它启动起来——这些都可以用 run_command 查。'
        + '连接好后再重试一次。）';
    }
    return hint;
  } catch { return ''; }
}

/**
 * 【1.1.67 加·路径不存在时，把「真实工作区在哪、该用哪个相对路径」直接贴回报错】
 *
 * 现场（鲸落修复鱼 2026-12-27 23:28–23:31）：她把压缩摘要里「关键路径（照抄，不许改写）」
 * 的旧绝对路径 `D:\WhaleMeadow` 当真理，连调 list_dir / read_file / find_files 全部
 * ENOENT / 「目录不存在」，直到最后才跑 Get-Location 看到真实工作区
 * `D:\小鱼Agent\sandbox\sessions\smy2hl9xqiqak`（相对路径 `WhaleMeadow/...` 一直可用）。
 * 人一眼能看出来，是因为报错只有「不存在」——没告诉她工作区在哪、更没提示同名目录就在工作区里。
 * 这里做两件事：① 从报错里抠出不存在的路径；② 在工作区里按路径段找同名项，
 * 找到就直说「改用相对路径 X」；没找到也告诉她工作区是哪儿、让她 list_dir 看。
 * 只对 ENOENT/目录不存在/文件不存在 类结果动手；纯函数，绝不抛。
 *
 * @param {any} output 工具结果正文
 * @param {string} workspaceDir 本会话工作区绝对路径（agent.mjs 用 workspaceFor(sessionId) 算）
 * @returns {string} 命中返回提示（带换行开头），不命中返回空串
 */
export function missingPathHint(output, workspaceDir) {
  try {
    const s = typeof output === 'string' ? output : String(output ?? '');
    if (!s) return '';
    if (!/ENOENT|目录不存在|文件不存在|no such file/i.test(s)) return '';
    let p = '';
    const pats = [
      /ENOENT[^'"]*['"]([^'"]+)['"]/i,
      /目录不存在[：:]\s*([^\r\n]+)/,
      /文件不存在[：:]\s*([^\r\n]+)/,
    ];
    for (const re of pats) { const m = re.exec(s); if (m && m[1]) { p = String(m[1]).trim().replace(/^['"]|['"]$/g, ''); break; } }
    if (!p) return '';
    if (existsSync(p)) return ''; // 路径其实存在：这不是「路径不存在」这条错
    const ws = String(workspaceDir || '').trim();
    if (!ws || !existsSync(ws)) return '';
    const parts = p.split(/[\\/]+/).filter(Boolean);
    let hitRel = '';
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (!seg || /^[A-Za-z]:$/.test(seg) || seg === '.' || seg === '..') continue;
      try {
        if (existsSync(join(ws, seg))) { hitRel = parts.slice(i).join('/'); break; }
      } catch {}
    }
    if (hitRel) {
      return '\n\n（路径提示：' + p + ' 不存在。本会话工作区是 ' + ws + '（相对路径以它为根），下面有同名项——改用相对路径「' + hitRel + '」试试。'
        + '压缩摘要里的旧路径只是线索，可能已过期；以后别照原文再抄绝对路径。）';
    }
    if (isAbsolute(p)) {
      return '\n\n（路径提示：' + p + ' 不存在。本会话工作区是 ' + ws + '（相对路径都落在这儿）——'
        + '先用 list_dir "." 或 find_files 在工作区里找找真实位置，别拿旧路径反复重试。）';
    }
    return '\n\n（路径提示：工作区 ' + ws + ' 下没找到 ' + p + '——用 list_dir "." 看看它下面有什么，核对下路径写错没有。）';
  } catch { return ''; }
}
