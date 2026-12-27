/**
 * 【空转自动停 · 2026-12-27 按主人新口径重写】
 *
 * 旧版在 1.1.47 被整道删掉 —— 判据是「连续 25 圈、约 10 分钟无进展」，主人实测
 * 没空转却被误刹（「【装MCP鱼】在用 mcp 做建模」）。那套判据的毛病：只看
 * 「没写东西 + 熬了多久」，长活必被冤枉。
 *
 * 这版按主人 2026-12-27 的原话重定，触发要**同时**满足两条才算空转：
 *   ① **长时间多次读同一个文件**：同一个文件被反复读（read_file，
 *      或 run_command 里 `Get-Content <path>` / `cat <path>` 这种切片读源码）
 *      达到阈值（默认 6 次），且这期间**一次文件都没写成功过**；
 *   ② **连续多次说一样的话**：助手正文归一化后连续重复达到阈值（默认 3 次）。
 *
 * 检测到先**提醒**（程序提示注入）：「至少随便写一次文件证明你没空转」——
 * 写个结论文件、记一笔、改一处代码都行，写了就清零继续干。
 * 提醒满次数（默认 3 次，每次给若干个工具调用的改正窗口）后仍满足触发条件、
 * 且期间没有任何一次写文件成功 → 自动停，收尾说明原因（reset 语义同主人点停止）。
 *
 * 三条不许破（跟 repeat-guard 同一契约）：
 *   1. 提醒只是消息，**工具照常执行绝不拦截** —— check() 只在轮首读状态，
 *      noteTool()/noteText() 只记账。停机是「这一轮收尾」，不是掐工具。
 *   2. 提醒形制复用一次性提示：role:'user' + _internal + _dropRetryHint + context，
 *      开头「（程序提示：」，正文不出现「主人」二字（不冒充主人说话）。
 *   3. 纯内存、按轮（runAgent 一次调用）构造，用完即弃；时钟可注入，方便单测。
 *
 * env 可调：IDLE_STOP_READS（同文件读几次触发）/ IDLE_STOP_REPEATS（连说几句算重复）/
 * IDLE_STOP_WARNS（提醒几次后停）。改阈值先想清楚：太低会误刹长活，太高等于没装。
 */

export const IDLE_STOP_DEFAULTS = {
  reads: 6,       // 同一个文件被读几次算「反复读」
  repeats: 3,     // 连续说几句一样的话算重复
  warnings: 3,    // 提醒几次后还不写就停
  graceTools: 4,  // 每次提醒后，给几个工具调用的改正窗口（窗口内不再重复提醒）
};

/** 认作「写文件自证」的工具（跑成功才算；失败的写不算数，不清零）。 */
export const IDLE_WRITE_TOOLS = new Set([
  'write_file', 'edit_file', 'apply_patch', 'str_replace', 'create_file',
]);

/** run_command 里出现这些，认作「命令写了文件」—— 粗判，宁可少认（误放行一次
 *  只是多转一会儿，误判一次是把真干活冤枉成空转）。
 *
 * 【2026-12-27 严检补】裸 `>` 不能直接认：`2>&1`、`a->b` 里也有 `>`，认了等于
 * 「带重定向的只读命令也算写过文件」，账本被自己清零、守卫永远不响。所以重定向
 * 只在目标长得像文件（带 . / \，或带引号）时才认；`>&`、`>=`、`=>` 一律不认。 */
const CMD_WRITE_RE = /(Set-Content|Add-Content|Out-File|New-Item|mkdir|rmdir|Move-Item|Copy-Item|Remove-Item|git\s+(?:add|commit|checkout|restore|stash|reset)|\btee\b|>>?(?![&=>])\s*['"]?[^\s|;&]*[./\\])/i;

/** 从 run_command 的命令里抠出被读的那个文件（Get-Content/cat/type/head/tail …）。抠不到返回空串。
 *
 * 【2026-12-27 补·鲸鱼娘那次的真实写法】
 * 她抠源码写的是 `$p='D:\...\agent.mjs'; $c=Get-Content $p -Encoding UTF8; $c[3148..3205]` ——
 * 路径在变量赋值里，Get-Content 后面是变量名。光在 Get-Content 后面找引号路径抠不到，
 * 所以退而先认「变量赋值里的路径」(`$p = '...'` 形态)，再认命令参数里的路径。 */
export function readFileOfCommand(command) {
  const s = String(command ?? '');
  if (!s) return '';
  /* ① 变量赋值里的路径：$p='D:\...\x.mjs' / $f = "D:\..." */
  const vm = /\$\w+\s*=\s*(?:'([^']+)'|"([^"]+)")/.exec(s);
  if (vm) {
    const v = (vm[1] || vm[2] || '').trim();
    if (v && /[\\/]/.test(v)) return v;
  }
  /* ② Get-Content/cat/type… 后面的路径参数（引号里的，或盘符路径） */
  const m = /(?:Get-Content|gc|cat|type|head|tail)[^\r\n;]*?('([^']+)'|"([^"]+)"|([A-Za-z]:[\\/][^\s;|'"]+))/i.exec(s);
  if (!m) return '';
  return (m[2] || m[3] || m[4] || '').trim();
}

function normPath(p) {
  return String(p || '').trim().replace(/^['"]|['"]$/g, '').replace(/\\/g, '/').toLowerCase();
}

/** 归一后这句话算不算数：太短（嗯/我在）不计数，免得拿填充话当重复。 */
function normSpeech(text) {
  return String(text || '')
    .replace(/[（(][^）)]*[）)]/g, ' ')          // 括号里的旁白动作不算话
    .replace(/[\s。，、；：！？!?;:,."'…·\-—\[\]【】()（）]/g, '')
    .toLowerCase();
}

/**
 * 读环境变量给阈值。env 只认正整数，认不出来就用默认 —— 配错不许把守卫配成永不停/必停。
 */
export function idleStopConfig(env = process.env) {
  const num = (key, dflt) => {
    const v = Number(String(env?.[key] ?? '').trim());
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : dflt;
  };
  return {
    reads: num('IDLE_STOP_READS', IDLE_STOP_DEFAULTS.reads),
    repeats: num('IDLE_STOP_REPEATS', IDLE_STOP_DEFAULTS.repeats),
    warnings: num('IDLE_STOP_WARNS', IDLE_STOP_DEFAULTS.warnings),
    graceTools: IDLE_STOP_DEFAULTS.graceTools,
  };
}

/**
 * 建一个空转守卫（一个 runAgent 调用一个）。now 可注入（单测用假时钟）。
 */
export function createIdleGuard(opts = {}) {
  const cfg = { ...IDLE_STOP_DEFAULTS, ...(opts.config || {}) };
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();

  const readCounts = new Map();   // normPath → { path, n, firstAt }
  let lastSpeech = '';            // 上一句归一化正文
  let speechStreak = 0;           // 连着说同一句的次数
  let warnings = 0;               // 已经提醒过几轮
  let grace = 0;                  // 提醒后的改正窗口（按工具调用数计）
  let trigger = null;             // 当前触发详情 { kind:'reads'|'speech', file?, count, at }
  let wroteEver = false;          // 这一轮写成功过没有

  function clearAll() {
    readCounts.clear();
    lastSpeech = '';
    speechStreak = 0;
    warnings = 0;
    grace = 0;
    trigger = null;
    wroteEver = false;
  }

  function evalTrigger() {
    /* 写过一次就算自证清账 —— 反复读之后动手改文件，那是正常工程流程。 */
    if (wroteEver) return null;
    let hotFile = null;
    for (const v of readCounts.values()) {
      if (v.n >= cfg.reads && (!hotFile || v.n > hotFile.n)) hotFile = v;
    }
    if (hotFile) return { kind: 'reads', file: hotFile.path, count: hotFile.n, sinceMs: now() - hotFile.firstAt };
    if (speechStreak >= cfg.repeats && lastSpeech) {
      return { kind: 'speech', count: speechStreak, sinceMs: 0 };
    }
    return null;
  }

  return {
    config: cfg,

    /** 记一次「成功写文件」：清零全部空转账（这就是自证）。 */
    noteWrite() {
      wroteEver = true;
      readCounts.clear();
      lastSpeech = '';
      speechStreak = 0;
      warnings = 0;
      grace = 0;
      trigger = null;
    },

    /**
     * 记一次工具调用。args 可为对象或原始 JSON 字符串。
     * @returns {{kind:'write'|'readfile'|'other'}} 归类结果（方便调用方/测试确认）
     */
    noteTool(name, args, ok) {
      let a = args;
      if (typeof a === 'string') { try { a = JSON.parse(a); } catch { a = {}; } }
      const tool = String(name || '');
      if (grace > 0) grace--;

      if (IDLE_WRITE_TOOLS.has(tool)) {
        if (ok) this.noteWrite();
        return { kind: 'write' };
      }
      if (tool === 'run_command') {
        const cmd = String((a && a.command) || '');
        if (ok && CMD_WRITE_RE.test(cmd)) { this.noteWrite(); return { kind: 'write' }; }
        const f = readFileOfCommand(cmd);
        if (f) {
          const key = normPath(f);
          const e = readCounts.get(key) || { path: String(f), n: 0, firstAt: now() };
          e.n++;
          readCounts.set(key, e);
          return { kind: 'readfile', file: String(f) };
        }
        return { kind: 'other' };
      }
      if (tool === 'read_file') {
        const f = String((a && a.path) || '');
        if (f) {
          const key = normPath(f);
          const e = readCounts.get(key) || { path: f, n: 0, firstAt: now() };
          e.n++;
          readCounts.set(key, e);
          return { kind: 'readfile', file: f };
        }
      }
      return { kind: 'other' };
    },

    /**
     * 记一句助手正文（工具轮的过程旁白也算 —— 判断「连着说一样的话」看的就是她输出的每一句）。
     * 填充话（归一后不足 4 字）不计数也不重置连击 —— 否认不了正文的，它只当没听见。
     */
    noteText(text) {
      const s = normSpeech(text);
      if (s.length < 4) return { streak: speechStreak };
      if (s === lastSpeech) speechStreak++;
      else { lastSpeech = s; speechStreak = 1; }
      return { streak: speechStreak };
    },

    /**
     * 轮首判一次。返回：
     *   { action:'none' }                       —— 没空转，照常跑
     *   { action:'warn', info, warnings }       —— 空转苗头：注入提醒（warnings 是第几次）
     *   { action:'stop', info, warnings }       —— 提醒满了还没写：停这一轮
     */
    check() {
      const t = evalTrigger();
      if (!t) { trigger = null; return { action: 'none', warnings }; }
      trigger = t;
      if (grace > 0) return { action: 'none', warnings, info: t, cooling: true };
      if (warnings >= cfg.warnings) return { action: 'stop', info: t, warnings };
      warnings++;
      grace = cfg.graceTools;
      return { action: 'warn', info: t, warnings };
    },

    snapshot() {
      let hot = null;
      for (const v of readCounts.values()) if (!hot || v.n > hot.n) hot = v;
      return {
        wroteEver, warnings, speechStreak,
        hotFile: hot ? { path: hot.path, n: hot.n } : null,
        trigger,
      };
    },

    reset: clearAll,
  };
}

/** 提醒文案（注入给模型的程序提示；形制与 repeat-guard 一致）。 */
export function buildIdleWarnNote(info, warnings, maxWarnings) {
  const what = info.kind === 'reads'
    ? '同一个文件「' + info.file + '」已经被你读了 ' + info.count + ' 次，中间一次文件都没写'
    : '你连着 ' + info.count + ' 次说了几乎一模一样的话';
  return {
    role: 'user',
    content: '（程序提示：检测到空转苗头 —— ' + what
      + '（第 ' + warnings + '/' + maxWarnings + ' 次提醒）。'
      + '请至少随便写一次文件证明你没有空转：把已经查清的结论写成一个小文件、'
      + '记一笔进度，或者直接动手改一处代码都行 —— 写成一次这条提醒就清账，继续往下干。'
      + '再提醒满 ' + maxWarnings + ' 次还不写，我就把这一轮停在这儿，把话交回去了。）',
    _internal: true,
    _dropRetryHint: true,
    context: true,
  };
}

/** 停机时给主人看的收尾句。 */
export function buildIdleStopNote(info, warnings) {
  const what = info.kind === 'reads'
    ? '同一个文件（' + info.file + '）反复读了 ' + info.count + ' 次'
    : '连着 ' + info.count + ' 次说了相似的话';
  const mins = info.sinceMs > 60000 ? '、持续约 ' + Math.round(info.sinceMs / 60000) + ' 分钟' : '';
  return '这一轮我停在这儿了 —— ' + what + mins
    + '，提醒了 ' + warnings + ' 次让我至少写一次文件证明没空转，我一次都没写。'
    + '判断是空转，自动停在这儿了。不是干完了，是没再往下做的进展。'
    + '你回我一句「继续」或者告诉我该往哪走，我就接着来。';
}
