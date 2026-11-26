#!/usr/bin/env node
/**
 * journal-verify CLI —— 影子日志完整性门禁（只读）
 * ==================================================
 *
 * 用法：
 *   node scripts/journal-verify.mjs <sessionId>          # 校验一个会话
 *   node scripts/journal-verify.mjs --all                # 校验 journals 目录下全部会话
 *   node scripts/journal-verify.mjs <sid|--all> --json    # 机器可读
 *   node scripts/journal-verify.mjs <sid|--all> --limit=N # 只看最后 N 条事件
 *
 * 退出码：0=完整；1=有缺口（或坏行）；2=用法错 / 读不出来。
 *
 * ## 为什么单独一个脚本、不塞进 check-*.mjs
 * 这不是「某个功能有没有坏」的回归，是**运行时工具**：主人怀疑「她中间是不是断片了」
 * 时要能立刻对着真实目录跑一遍。所以它默认读 config.dataDir（也就是主人正在用的那份），
 * 而不是临时目录 —— 这点跟 check-*.mjs 正好相反，混在一起容易误伤。
 *
 * ## 开关
 *   XIAOYU_JOURNAL_VERIFY=0/off/false/... → 校验被关，一律报完整、退 0。
 *   （和模块头注释是同一个变量，脚本不另立开关。）
 *
 * ## 失败时的行为
 * 只读：全文件没有一处 fs.write*，跑多少次都不改数据。脚本自己整体 try/catch，
 * 读盘炸了也只影响这个门禁 —— 主链路本来就没引用它，退 2 表示「查不了」，绝不假装绿。
 */
import process from 'node:process';
import { listJournalSessions, verifyJournal, formatVerify, verdictExitCode, VERIFY_ENV } from '../src/harness/journal-verify.mjs';

const USAGE = [
  '用法：node scripts/journal-verify.mjs <sessionId|--all> [--json] [--limit=N]',
  '  --json     机器可读（JSON.stringify 后一行输出）',
  '  --limit=N  只看最后 N 条事件（默认全量；窗口截断会让开头几条调用变假缺口）',
  '  --help     显示这段',
  '退出码：0=完整，1=有缺口，2=用法错/读不出来。',
].join('\n');

/** 解析参数（写成人肉小解析器：参数就四个，不值得上库） */
function parseArgs(argv) {
  const out = { target: '', json: false, limit: 0, help: false, bad: '' };
  for (const a of argv) {
    if (a === '--json') out.json = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--all') out.target = '--all';
    else if (/^--limit=\d+$/.test(a)) out.limit = Number(a.slice('--limit='.length));
    else if (a.startsWith('-')) out.bad = a;
    else if (!out.target) out.target = a;
    else out.bad = a;
  }
  return out;
}

/** 单会话结果 → 精简 JSON 条目（不带 events，几十万条塞不进终端） */
function toItem(sessionId, v) {
  return {
    sessionId,
    ok: !!v.ok,
    disabled: v.disabled || false,
    fatal: v.fatal || null,
    gaps: v.gaps || [],
    counts: v.counts || {},
    firstAt: v.firstAt || null,
    lastAt: v.lastAt || null,
    shards: (v.files || []).length,
    exitCode: verdictExitCode(v),
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) { console.log(USAGE); return 0; }
  if (args.bad || !args.target) {
    console.error('参数有问题：' + (args.bad || '缺少 <sessionId|--all>') + '\n\n' + USAGE);
    return 2;
  }
  const opts = args.limit > 0 ? { limit: args.limit } : {};
  const sessions = args.target === '--all' ? listJournalSessions({}) : [args.target];

  if (!sessions.length) {
    if (args.json) console.log(JSON.stringify({ mode: 'all', ok: true, sessions: [], totals: { sessions: 0, incomplete: 0, gaps: 0, badLines: 0 } }));
    else console.log('日志校验：' + '没有可校验的日志（.state/journals 为空）');
    return 0;
  }

  const items = [];
  for (const sid of sessions) items.push(toItem(sid, verifyJournal(sid, opts)));
  const totals = {
    sessions: items.length,
    incomplete: items.filter((x) => !x.ok).length,
    gaps: items.reduce((n, x) => n + x.gaps.length, 0),
    badLines: items.reduce((n, x) => n + (x.counts.badLines || 0), 0),
    fatal: items.filter((x) => x.fatal).length,
  };
  /* 取最严重的那个退出码：0 完整 < 1 有缺口 < 2 查不了 */
  const exitCode = items.reduce((n, x) => Math.max(n, x.exitCode), 0);

  if (args.json) {
    console.log(JSON.stringify({ mode: args.target === '--all' ? 'all' : 'one', ok: exitCode === 0, totals, sessions: items }));
    return exitCode;
  }

  if (args.target === '--all') {
    /* 全部会话逐个摊开会几十屏，所以这里压成一行一个（详情请在单会话模式看） */
    const byKind = new Map();
    const kindOf = (it) => {
      const k = new Map();
      for (const g of it.gaps) k.set(g.kind, (k.get(g.kind) || 0) + 1);
      return k;
    };
    for (const it of items) for (const [k, n] of kindOf(it)) byKind.set(k, (byKind.get(k) || 0) + n);
    const fmt = (iso) => (iso ? String(iso).slice(5, 19).replace('T', ' ') : '—');
    console.log('日志校验（全部 ' + items.length + ' 个会话）：完整 ' + (items.length - totals.incomplete)
      + ' · 有缺口 ' + totals.incomplete + ' · 坏行 ' + totals.badLines + (totals.fatal ? ' · 读不出 ' + totals.fatal : ''));
    for (const it of items.slice().sort((a, b) => b.gaps.length - a.gaps.length)) {
      const c = it.counts || {};
      const tail = [...kindOf(it)].map(([k, n]) => k + ' ' + n).join(', ');
      console.log('  ' + (it.ok ? '✓' : '✗') + ' ' + it.sessionId
        + '  事件 ' + (c.events || 0) + ' · turn ' + (c.turns || 0) + ' · step ' + (c.steps || 0)
        + ' · 工具 ' + (c.tools || 0) + ' · 坏行 ' + (c.badLines || 0)
        + ' · ' + fmt(it.firstAt) + '→' + fmt(it.lastAt)
        + (it.ok ? '' : '  [' + tail + ']'));
    }
    console.log('——— 合计缺口 ' + totals.gaps + ' 处'
      + (byKind.size ? '（' + [...byKind].map(([k, n]) => k + ' ' + n).join(', ') + '）' : '') + ' ———');
  } else {
    console.log(formatVerify(verifyJournal(sessions[0], opts), { sessionId: sessions[0] }));
  }

  if (exitCode !== 0) {
    console.log('提示：exit=' + exitCode + (exitCode === 2 ? ' 表示日志读不出来，不能当成完整' : ' 表示日志有断口')
      + '；' + VERIFY_ENV + '=0 可关闭校验。');
  }
  return exitCode;
}

try {
  process.exitCode = main();
} catch (e) {
  console.error('[journal-verify] 脚本自己出错：' + (e && e.message));
  process.exitCode = 2;
}
