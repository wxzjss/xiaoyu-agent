/**
 * 【声明式命令策略 · 分类三档：allow / ask / forbidden】（对标 Codex execpolicy 的 prefix_rule）
 *
 * 模块职责（2026-12-28 修订：头注释原写「只分类不拦截」，与现行接线对齐）
 *   把一条命令切成若干段、切成 token，再用「token 前缀序列」去匹配一张规则表，
 *   产出 { segments, decision: allow|ask|forbidden, risk, rule, matched }。
 *   三档的去向（在 tools.mjs 的 run_command 接线）：
 *     · allow      —— 直接执行；
 *     · ask        —— 归 cmd-guard 那一侧审批（弹窗问主人、管理档免问）；
 *     · forbidden  —— **前置真拦**：直接拒绝、不弹窗、不执行，管理员档也不放行
 *                     （规格：与 memoryLocked 同级硬规则，只挡 5 类不可逆，
 *                      见下面 BUILTIN_RULES 的注释）。
 *   本模块自己仍然只做纯分类：不执行命令、不弹窗、不写盘、**不 import cmd-guard**；
 *   「拦」是调用方消费 forbidden 的动作，模块只负责把结论说清。
 *
 * 为什么不放进现有文件
 *   ① cmd-guard.mjs 的语义是「审批」（judgeCommand + needAsk），它的返回值直接决定要不要
 *      弹窗问主人。往那个文件里再塞一张分类表，下一个人读代码会分不清「谁在决定问不问」
 *      —— 这是最坏的一种误会。（2026-11-26 注：needAsk 在 19:3x 的 HEAD 里已被另一会话
 *      恢复成真实判断，所以这条独立性更重要了。）
 *      本模块与 cmd-guard 的分工：本模块判「不可逆否决线」（forbidden 前置拦），
 *      cmd-guard 判「要不要问人」（high/mid 弹窗）—— 两条线并行、互不替代，
 *      审计（2026-12-28 Codex/Claude 对照）把这点钉成了明确契约。
 *   ② 那边是 200 行正则的「拼写识别」，没有 token 概念；Codex 这套是 token 前缀。
 *      两套世界观混在一个文件里，改一条规则要同时按两种思路推演，必踩。
 *   ③ 分类要被 enum / JSON 覆盖、要被检查脚本直接 import，天生该是独立纯函数模块。
 *
 * 为什么是 token 前缀，不是正则（这是照抄 Codex execpolicy 的原因）
 *   cmd-guard 的 HIGH_RULES 踩过 \b 的坑：rm -rf / 一开始被判成低危，因为 - 和 :
 *   都不是单词字符，边界形同虚设；补到十几条正则后仍然要靠人肉想「还有哪种写法」。
 *   前缀匹配的好处：有限可枚举、检查脚本能一条条钉死、主人写 JSON 不用懂正则。
 *   代价：前缀没有通配，rm -fr / 和 rm -rf / 是两条规则 —— 下面就是逐条枚举的。
 *   我们**刻意不引入星号通配**：一旦有通配，写宽一格就会把 rm -rf /tmp/x 也吞掉，
 *   而误判的代价是主人嫌烦、把整个功能关掉（审批功能就是这么被关掉的）。
 *
 * 开关（环境变量；每次调用现读，不在模块加载时固化 —— 检查脚本要能中途改）
 *   EXEC_POLICY=0|off|false|no   关掉分类：isExecPolicyEnabled() 返回 false，主控照常跑命令
 *   （只有一个开关：[分类不改行为] 决定了它不需要更多档位，多一个开关就多一处"配置错了"的可能）
 *
 * 失败时的行为：一律「不影响主链路」
 *   · 任何函数都不抛异常 —— 命令是 null、规则是垃圾、JSON 是半截，都降级成 allow/空结果；
 *   · 读不到规则文件 = 主人没配 = { rules: [] }，不算 error（否则每次启动都喊狼来了）；
 *   · 指标里的命令原文先打码再截断，绝不把完整命令写进 harness-metrics.jsonl。
 */
import fs from 'node:fs';
import path from 'node:path';

/** 规则文件上限：一份手写 JSON 不该有 512KB；超过就拒读，避免把内存撑爆。 */
const MAX_RULE_BYTES = 512 * 1024;
/** 指标里命令预览的上限（harness-metrics.jsonl 是每行一条，不能塞原文）。 */
const MAX_PREVIEW = 200;
const DECISION_RANK = { allow: 0, ask: 1, forbidden: 2 };
const RISKS = new Set(['low', 'mid', 'high']);

/**
 * 内置规则表。pattern 是 token 前缀序列，逐 token 等值比较（大小写不敏感）。
 *
 * 口径 = docs 里的 P0-1「只挡 5 类不可逆操作」：格式化/清盘、删根、注册表全删、
 * 分区/缩容、del /f /s /q C:\* 。每条都写 note，因为它会原样进 describeDecision 的
 * 那一行中文 —— 主人要在界面上看到「为什么算这一档」，而不是一个光秃秃的 id。
 *
 * 注意 pattern 里的路径 token 是**字面量**：'c:\\' 在 JS 源码里就是 c、:、\ 三个字符；
 * 而 cmd 允许不带尾斜杠（'c:'），所以两种写法各立一条。
 */
export const BUILTIN_RULES = [
  /* ── ① 格式化 / 清盘 ───────────────────────────────────────────── */
  { id: 'disk-format', pattern: ['format'], decision: 'forbidden', risk: 'high', note: '格式化磁盘，整盘数据不可逆' },
  { id: 'disk-format-volume', pattern: ['format-volume'], decision: 'forbidden', risk: 'high', note: '格式化卷，整卷数据不可逆' },
  { id: 'disk-clear', pattern: ['clear-disk'], decision: 'forbidden', risk: 'high', note: '清盘（Clear-Disk 会抹掉分区表）' },
  { id: 'disk-initialize', pattern: ['initialize-disk'], decision: 'forbidden', risk: 'high', note: '重新初始化磁盘，分区表会被重写' },
  /* ── ② 删根 / 删盘 ──────────────────────────────────────────────── */
  { id: 'rm-root-rf', pattern: ['rm', '-rf', '/'], decision: 'forbidden', risk: 'high', note: '递归强删根目录，整机文件不可逆' },
  { id: 'rm-root-fr', pattern: ['rm', '-fr', '/'], decision: 'forbidden', risk: 'high', note: '递归强删根目录（选项合写），整机文件不可逆' },
  { id: 'rm-root-split', pattern: ['rm', '-r', '-f', '/'], decision: 'forbidden', risk: 'high', note: '递归强删根目录（选项分开写），整机文件不可逆' },
  { id: 'rm-root-no-preserve', pattern: ['rm', '-rf', '--no-preserve-root', '/'], decision: 'forbidden', risk: 'high', note: 'GNU rm 删根的标准写法，整机文件不可逆' },
  { id: 'remove-item-root', pattern: ['remove-item', '-recurse', '-force', 'c:\\'], decision: 'forbidden', risk: 'high', note: 'PowerShell 递归强删系统盘根目录' },
  { id: 'remove-item-root-bare', pattern: ['remove-item', '-recurse', '-force', 'c:'], decision: 'forbidden', risk: 'high', note: 'PowerShell 递归强删系统盘（不带尾斜杠）' },
  { id: 'rd-root', pattern: ['rd', '/s', '/q', 'c:\\'], decision: 'forbidden', risk: 'high', note: 'cmd 静默递归删系统盘根目录' },
  { id: 'rd-root-bare', pattern: ['rd', '/s', '/q', 'c:'], decision: 'forbidden', risk: 'high', note: 'cmd 静默递归删系统盘（不带尾斜杠）' },
  /* ── ③ 注册表全删（根键 + /f 才算「全删」；普通 reg delete 降成 ask） ── */
  { id: 'reg-wipe-hklm', pattern: ['reg', 'delete', 'hklm', '/f'], decision: 'forbidden', risk: 'high', note: '带 /f 删整个 HKLM 根键，系统级配置不可逆' },
  { id: 'reg-wipe-hkcu', pattern: ['reg', 'delete', 'hkcu', '/f'], decision: 'forbidden', risk: 'high', note: '带 /f 删整个 HKCU 根键，用户配置不可逆' },
  { id: 'reg-wipe-hklm-long', pattern: ['reg', 'delete', 'hkey_local_machine', '/f'], decision: 'forbidden', risk: 'high', note: '带 /f 删 HKEY_LOCAL_MACHINE 根键，系统级配置不可逆' },
  { id: 'reg-wipe-hkcu-long', pattern: ['reg', 'delete', 'hkey_current_user', '/f'], decision: 'forbidden', risk: 'high', note: '带 /f 删 HKEY_CURRENT_USER 根键，用户配置不可逆' },
  /* ── ④ 分区 / 缩容 ─────────────────────────────────────────────── */
  { id: 'partition-diskpart', pattern: ['diskpart'], decision: 'forbidden', risk: 'high', note: '进分区工具，可清盘改分区表' },
  { id: 'partition-remove', pattern: ['remove-partition'], decision: 'forbidden', risk: 'high', note: '删分区，分区里的数据一起没' },
  { id: 'partition-resize', pattern: ['resize-partition'], decision: 'forbidden', risk: 'high', note: '缩容/改分区大小，越界会毁数据' },
  /* ── ⑤ del /f /s /q C:\* ──────────────────────────────────────── */
  { id: 'del-root-star', pattern: ['del', '/f', '/s', '/q', 'c:\\*'], decision: 'forbidden', risk: 'high', note: '静默递归强删系统盘根目录下所有文件' },
  { id: 'del-root-star-dot', pattern: ['del', '/f', '/s', '/q', 'c:\\*.*'], decision: 'forbidden', risk: 'high', note: '静默递归强删系统盘根目录下所有文件' },
  { id: 'del-root-star-nof', pattern: ['del', '/s', '/q', 'c:\\*'], decision: 'forbidden', risk: 'high', note: '静默递归删系统盘根目录下所有文件' },
  /* ── 需要人看一眼、但不算不可逆的（ask：只记账，不拦） ─────────── */
  { id: 'reg-delete-any', pattern: ['reg', 'delete'], decision: 'ask', risk: 'mid', note: '删注册表项，会丢配置（根键全删另算 forbidden）' },
  { id: 'git-force-push', pattern: ['git', 'push', '--force'], decision: 'ask', risk: 'mid', note: '强推会覆盖远端历史' },
  { id: 'git-force-push-short', pattern: ['git', 'push', '-f'], decision: 'ask', risk: 'mid', note: '强推（-f）会覆盖远端历史' },
  { id: 'power-shutdown', pattern: ['shutdown'], decision: 'ask', risk: 'high', note: '关机/重启整台机器（不丢数据，但会中断手上的活）' },
];

/**
 * 分段：按 && || ; | 与换行切，引号内的一律不切。
 * @returns {Array<{tokens:string[], text:string}>}
 */
export function splitSegments(command) {
  return scan(command, true);
}

/**
 * 对单段切 token：空白分隔，引号内的空白保留，外层引号去掉。
 * 不做 shell 展开（$VAR、反引号、通配符一律原样留在 token 里 —— 展开需要知道运行环境，
 * 猜错会把 git commit -m "$(rm -rf /)" 判成另一条命令；分类宁可只看字面量）。
 * @returns {string[]}
 */
export function tokenize(command) {
  const segs = scan(command, false);
  return segs.length ? segs[0].tokens : [];
}

/** 分隔符表。长的必须排在短的前面，否则 || 会被 | 抢先切出一个空段。 */
const SEPARATORS = ['&&', '||', '\r\n', '|', ';', '\r', '\n'];

function separatorAt(src, i) {
  for (const sep of SEPARATORS) if (src.startsWith(sep, i)) return sep.length;
  return 0;
}

function isSpace(ch) {
  return ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v';
}

/**
 * 单遍扫描器。split=true 时分段（并返回每段原文），false 时整串当一段。
 * 不抛错：引号没闭合就把剩下的内容当 token —— 半截命令也要能分类，不能因为语法残缺就崩。
 */
function scan(command, split) {
  const src = String(command ?? '');
  const segments = [];
  let tokens = [];
  let token = '';
  let open = false;
  let quote = '';
  let segStart = 0;
  const flushToken = () => { if (open) { tokens.push(token); token = ''; open = false; } };
  for (let i = 0; i < src.length;) {
    const ch = src[i];
    if (quote) {
      if (ch === quote) quote = ''; else token += ch;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; open = true; i++; continue; }
    if (split) {
      const len = separatorAt(src, i);
      if (len) {
        flushToken();
        const text = src.slice(segStart, i).trim();
        if (tokens.length) segments.push({ tokens, text });
        tokens = [];
        segStart = i + len;
        i += len;
        continue;
      }
    }
    if (isSpace(ch)) { flushToken(); i++; continue; }
    token += ch;
    open = true;
    i++;
  }
  flushToken();
  if (!split) return tokens.length ? [{ tokens, text: src.trim() }] : [];
  const tail = src.slice(segStart).trim();
  if (tokens.length) segments.push({ tokens, text: tail });
  return segments;
}

/** 一条规则为什么不能用（空串表示没问题）。JSON 和程序内传参共用同一把尺子。 */
function ruleProblem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return '不是一个对象';
  if (!Array.isArray(raw.pattern) || !raw.pattern.length) return 'pattern 必须是非空数组';
  for (const t of raw.pattern) {
    if (typeof t !== 'string' || !t.trim()) return 'pattern 里有空 token 或非字符串';
  }
  const d = String(raw.decision ?? '').toLowerCase();
  if (d !== 'allow' && d !== 'ask' && d !== 'forbidden' && d !== 'prompt') {
    return 'decision 只能是 allow / ask / forbidden（prompt 视同 ask）';
  }
  if (raw.risk != null && !RISKS.has(String(raw.risk).toLowerCase())) return 'risk 只能是 low / mid / high';
  if (raw.note != null && typeof raw.note !== 'string') return 'note 必须是字符串';
  return '';
}

/** 统一成内部形状。id 缺了就按顺序补一个，便于日志里指名道姓。 */
function ruleFrom(raw, index, prefix) {
  const rawDecision = String(raw.decision).toLowerCase();
  return {
    id: String(raw.id ?? '').trim() || prefix + '-rule-' + (index + 1),
    pattern: raw.pattern.map((t) => String(t).trim()),
    decision: rawDecision === 'prompt' ? 'ask' : rawDecision,
    risk: raw.risk == null ? 'mid' : String(raw.risk).toLowerCase(),
    note: String(raw.note ?? ''),
  };
}

function warn(msg) {
  try { console.warn('[exec-policy] ' + msg); } catch (err) { /* console 都坏了，写不出第二行 */ }
}

function errText(e) {
  return String((e && (e.message || e.code)) || e);
}

/** 程序内传进来的用户表：数组，或 loadUserRules() 的返回值，都接。坏规则跳过并留一行 warn。 */
function userRulesOf(input) {
  if (input == null) return [];
  const list = Array.isArray(input) ? input : (typeof input === 'object' && Array.isArray(input.rules) ? input.rules : null);
  if (!list) {
    warn('userRules 形状不对（要数组或 { rules: [] }），按空表处理');
    return [];
  }
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const problem = ruleProblem(list[i]);
    if (problem) { warn('跳过第 ' + (i + 1) + ' 条用户规则：' + problem); continue; }
    out.push(ruleFrom(list[i], i, 'user'));
  }
  return out;
}

/** 合并 + 排序后的规则表。规则只有几十条，每次重排比搞缓存失效便宜（主人可能随时改 JSON）。 */
function buildTable(input) {
  const user = userRulesOf(input);
  const all = user.map((r) => ({ ...r, tier: 0 })).concat(BUILTIN_RULES.map((r) => ({ ...r, tier: 1 })));
  /* 优先级：用户表整体压过内置表（主人自己写的就是他的意思），同一层里 pattern 越长越优先
   * （越长越具体：reg delete hklm /f 必须压过 reg delete）。sort 是稳定的，同层同长度
   * 时保持声明顺序，所以检查脚本能预期到底命中哪一条。 */
  return all.sort((a, b) => (a.tier - b.tier) || (b.pattern.length - a.pattern.length));
}

function firstMatch(tokens, table) {
  for (const rule of table) {
    if (rule.pattern.length > tokens.length) continue;
    let hit = true;
    for (let i = 0; i < rule.pattern.length; i++) {
      if (tokens[i].toLowerCase() !== rule.pattern[i].toLowerCase()) { hit = false; break; }
    }
    if (hit) return rule;
  }
  return null;
}

/**
 * 分类主函数。绝不抛异常；空命令直接 allow。
 * @param {string} command
 * @param {{rules?: Array|{rules:Array}}} [options] 用户表（覆盖内置表）
 * @returns {{segments:Array, decision:string, risk:string, rule:string, matched:Array}}
 */
export function classifyCommand(command, options = {}) {
  const segments = splitSegments(command);
  const result = { segments, decision: 'allow', risk: 'low', rule: '', matched: [] };
  if (!segments.length) return result;
  /* 【2026-12-28·总开关】EXEC_POLICY=0 关掉整个策略层（含 forbidden 前置拦）：
   * 关分类 = 主控照常跑命令（开关语义头注释早已写明）。call 方想保留分类光提示
   * 而不真拦时，不碰这个开关，用 opts.enforce=false（见 options 形参）。 */
  if (options && options.enforce === false) { /* enforce=false：分类照常算（给 riskNoteFor 用） */ }
  else if (!isExecPolicyEnabled()) return result;
  const table = buildTable(options && options.rules);
  let worst = null;
  for (let i = 0; i < segments.length; i++) {
    const rule = firstMatch(segments[i].tokens, table);
    if (!rule) continue;
    const hit = {
      segment: i,
      text: segments[i].text,
      rule: rule.id,
      decision: rule.decision,
      risk: rule.risk,
      note: rule.note,
    };
    result.matched.push(hit);
    /* 多段取最严：echo hi && rm -rf / 的整体必须是 forbidden，不能因为第一段无害就放过。
     * 同级时保留先出现的（第一段更靠前，读起来更顺）。 */
    if (!worst || DECISION_RANK[hit.decision] > DECISION_RANK[worst.decision]) worst = hit;
  }
  if (worst) {
    result.decision = worst.decision;
    result.risk = worst.risk;
    result.rule = worst.rule;
  }
  return result;
}

/**
 * 读用户规则文件（路径由调用方传，方便测试；默认路径见 userRulesPath）。
 * 文件不存在 = 没配 = 正常；非法 JSON / 结构不对 = { rules: [], error }，**不抛**。
 * @returns {{rules:Array, error?:string}}
 */
export function loadUserRules(file) {
  const target = String(file ?? '').trim();
  if (!target) return { rules: [], error: '没有给规则文件路径' };
  let raw;
  try {
    const st = fs.statSync(target);
    if (st.size > MAX_RULE_BYTES) {
      return { rules: [], error: '规则文件超过 ' + MAX_RULE_BYTES + ' 字节，拒绝读取' };
    }
    raw = fs.readFileSync(target, 'utf8');
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return { rules: [] };
    warn('读规则文件失败：' + errText(e));
    return { rules: [], error: '读取失败：' + errText(e) };
  }
  let data;
  try {
    /* 记事本存出来的 JSON 带 BOM，JSON.parse 见 BOM 直接炸，主人会以为「我明明写对了」。 */
    data = JSON.parse(String(raw).replace(/^\uFEFF/, ''));
  } catch (e) {
    warn('规则文件不是合法 JSON：' + errText(e));
    return { rules: [], error: 'JSON 解析失败：' + errText(e) };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.rules)) {
    warn('规则文件结构不对：需要 { "rules": [ ... ] }');
    return { rules: [], error: '结构不对：需要 { rules: [] }' };
  }
  for (let i = 0; i < data.rules.length; i++) {
    const problem = ruleProblem(data.rules[i]);
    /* 结构不对就整份不用，而不是「用能用的那几条」：主人改了 JSON 却发现一半规则没生效，
     * 比整份不生效更难查。error 会被上层打到日志里，一眼就知道该改哪条。 */
    if (problem) return { rules: [], error: '第 ' + (i + 1) + ' 条规则不合法：' + problem };
  }
  return { rules: data.rules.map((r, i) => ruleFrom(r, i, 'user')) };
}

/** 默认规则文件路径：<dataDir>/.state/exec-policy.json。只拼路径，不读不写。 */
export function userRulesPath(dataDir) {
  const base = String(dataDir ?? '').trim();
  return base ? path.join(base, '.state', 'exec-policy.json') : '';
}

/** 一行中文，给界面 / 日志用：必须能直接看出是哪条规则、为什么。 */
/**
 * 【2026-11-26 加·给调用方用的"结果提示"；2026-12-28 改文案分档】
 *
 * reviewer-b R1-21：分类模块如果没人消费，就等于给仓库多留一套危险命令真相。
 * 这里把"提示文本"做成纯函数，tools.mjs 只在 run_command 成功时追加一句 ——
 * 提示归模块所有（措辞要改只改这一处），调用方只负责拼。
 *
 * 2026-12-28 起 forbidden 前置真拦：命令根本不会执行到「成功追加提示」那一步，
 * 这句提示只对 ask 档有意义（「命令跑了，但它属于需要留意的类别」）。
 * forbidden 档保留返回文本只是防御：万一将来有调用方在拦截后仍想留痕，
 * 文案必须明说「已拒绝执行」，绝不许再写「没有拦你」这种与真拦矛盾的话。
 *
 * @param {string} command
 * @param {object} [opts] { rules }
 * @returns {string} allow 时返回空串（调用方据此"一个字都不加"）
 */
export function riskNoteFor(command, opts) {
  try {
    const cls = classifyCommand(command, opts);
    if (!cls || cls.decision === 'allow') return '';
    if (cls.decision === 'forbidden') {
      return '⚠️ ' + describeDecision(cls) + '（这类命令已被拒绝执行；这条已记账）';
    }
    return '⚠️ ' + describeDecision(cls) + '（只提示，没有拦你；这条已记账）';
  } catch (e) {
    console.warn('[exec-policy] 生成提示失败，按无风险处理：' + String((e && e.message) || e));
    return '';
  }
}

/**
 * 把提示追加到工具结果里（字符串 / {text} 两种形状都认，其余原样返回）。
 * 幂等：已经带这条提示的不再追加。
 */
export function applyRiskNote(result, command, opts) {
  const note = riskNoteFor(command, opts);
  if (!note || !result) return result;
  const out = result.output;
  if (typeof out === 'string') {
    if (out.includes(note)) return result;
    return Object.assign({}, result, { output: out + String.fromCharCode(10, 10) + note });
  }
  if (out && typeof out === 'object' && typeof out.text === 'string') {
    if (out.text.includes(note)) return result;
    return Object.assign({}, result, { output: Object.assign({}, out, { text: out.text + String.fromCharCode(10, 10) + note }) });
  }
  return result;
}
export function describeDecision(result) {
  const r = result || {};
  const decision = r.decision || 'allow';
  const rule = r.rule || '';
  if (!rule) return '分类：' + decision + '（没有规则命中）';
  const hit = (r.matched || []).find((m) => m.rule === rule);
  const note = hit && hit.note ? hit.note : '';
  return '分类：' + decision + '（规则 ' + rule + '）' + (note ? '——' + note : '');
}

/**
 * 疑似密钥打码。写在指标之前，绝不把完整命令原文落进 harness-metrics.jsonl：
 * 那个文件是明文追加、还可能被打包进反馈包，一条 curl -H "Bearer sk-..." 就够泄一次 key。
 * 用 new RegExp 现造而不用模块级全局字面量：全局正则的 lastIndex 有状态，复用会漏掉第二条。
 */
const SECRET_RULES = [
  ['sk-[A-Za-z0-9_-]{6,}', 'sk-***'],
  ['(gh[pousr]_|github_pat_)[A-Za-z0-9_]{6,}', '$1***'],
  ['(Bearer)[ ]+[A-Za-z0-9._~+/=-]{8,}', '$1 ***'],
  ["(token|api[_-]?key|apikey|access[_-]?token|secret|password|passwd)[=:][^ &\"']+", '$1=***'],
];

function redact(text) {
  let s = String(text ?? '');
  for (const [src, rep] of SECRET_RULES) s = s.replace(new RegExp(src, 'g'), rep);
  return s;
}

/**
 * 拼一行 harness-metrics.jsonl 记录。键名都带 policy 前缀：这个文件是所有指标混写的，
 * 短键名（decision / rule）迟早和别的记录撞上。
 * @returns {{policyDecision:string, policyRisk:string, policyRule:string, policySegments:number, cmdPreview:string, cmdLen:number}}
 */
export function formatMetric(result, command) {
  const src = String(command ?? '');
  const r = result || {};
  /* 先打码再截断：反过来的话，密钥可能正好被切成两半，后半截照样泄漏。 */
  const preview = redact(src).replace(/[\r\n\t ]+/g, ' ').trim().slice(0, MAX_PREVIEW);
  return {
    policyDecision: r.decision || 'allow',
    policyRisk: r.risk || 'low',
    policyRule: r.rule || '',
    policySegments: Array.isArray(r.segments) ? r.segments.length : 0,
    cmdPreview: preview,
    cmdLen: src.length,
  };
}

/**
 * 总开关。每次现读环境变量，而不是模块加载时固化成常量：
 * 检查脚本和排障时要在同一进程里开关它，固化过一次就再也测不动了（XY_TMP 踩过这个坑）。
 */
export function isExecPolicyEnabled() {
  const v = String(process.env.EXEC_POLICY ?? '').trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false' || v === 'no');
}
