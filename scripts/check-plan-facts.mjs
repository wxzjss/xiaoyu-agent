/**
 * 计划书事实核对：把文档里每个 `文件:行号` 和每个脚本名都真去盘上验一遍。
 *
 * 【为什么要有这个脚本】
 * 三份计划书跑了 7 轮自审，累计抓出 13 处错，其中 **4 处是行号错、4 处是脚本名不存在**。
 * 靠人眼记行号不可靠 —— 而且工作区一直在变（`src/agent.mjs` 一天里从 3137 行涨到 3207 行），
 * 昨天对的今天就可能错。所以把「核对」这件事做成脚本，改完文档跑一次。
 *
 * 【三条豁免规则（v1.1 加，都是为了消假阳性）】
 *   1. 代码围栏 ``` 内的内容不参与路径核对 —— 那里面的 `src/a.mjs` 是示例占位，不是引用。
 *   2. 「修订记录 / 变更记录」整段不参与失效事实检查 —— 那一段的工作就是记录「曾经写错、已修正」。
 *   3. 标了「待建 / 新建 / 已建」的，按**整个表格块**判（而不是当前行）—— 验收表里是
 *      `| 脚本 | 待建 |` 两列分开写的，只看当前行会漏掉右邻格。
 *
 * 用法：
 *   node scripts/check-plan-facts.mjs                    # 核对全部计划书
 *   node scripts/check-plan-facts.mjs docs/某个文件.md    # 只核一个
 *
 * 退出码：0 = 全对；1 = 有问题（打印明细）
 *
 * 只读，不改任何文件。
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 默认核对这些文档 */
const DEFAULT_DOCS = [
  'docs/对标整改总计划书.md',
  'docs/DeepSeek-Harness对标调研计划书.md',
  'docs/Pi架构对标调研计划书.md',
  'docs/DSH机制补遗与交叉核对.md',
];

/**
 * 裸文件名（不带目录）→ 实际路径。
 * 只收录「本仓库里确实存在、文档里常以裸名引用」的那些；
 * 不在表里的一律跳过（比如 dsh 的 `index.js`、Pi 的 `agent-loop.ts`，那是外部源码，本地没有）。
 */
const BARE = {
  'agent.mjs': 'src/agent.mjs',
  'llm.mjs': 'src/llm.mjs',
  'compress.mjs': 'src/compress.mjs',
  'tools.mjs': 'src/tools.mjs',
  'sessions-core.mjs': 'src/sessions-core.mjs',
  'inbox.mjs': 'src/inbox.mjs',
  'read-track.mjs': 'src/read-track.mjs',
  'cmd-guard.mjs': 'src/cmd-guard.mjs',
  'ui-guard.mjs': 'src/ui-guard.mjs',
  'server.mjs': 'src/server.mjs',
  'scheduler.mjs': 'src/harness/scheduler.mjs',
  'tool-spec.mjs': 'src/harness/tool-spec.mjs',
  'tool-protocol.mjs': 'src/harness/tool-protocol.mjs',
  'telemetry.mjs': 'src/harness/telemetry.mjs',
  'dsh-skills.mjs': 'src/dsh-skills.mjs',
  'rates.mjs': 'src/rates.mjs',
  'settings.mjs': 'src/settings.mjs',
};

/** 文档里明确标了「待建 / 新建 / 已建」的脚本，不算错 */
const NEW_MARKERS = ['待建', '新建', '已建'];

/**
 * 已知待建的门禁脚本 —— 计划书验收表里登记了、但本轮还没写出来的。
 * **每写出一个，就从这里删一行**；留着会让「文件不存在」永远静默通过。
 * 这批是批次 A/B 的交付物，见 `docs/对标整改总计划书.md` §9 验收总表。
 */
const PENDING_KNOWN = new Set([
  'check-truncated-toolcall.mjs',   // P1-1
  'check-repeat-guard.mjs',         // P1-3
  'check-journal-append.mjs',       // P1-5
  'check-tool-self-desc.mjs',       // P1-6
  'check-compress-budget.mjs',      // P1-7
  'check-compress-lock.mjs',        // P1-5 / L-3
  'check-tool-error-classify.mjs',  // L-4
]);

/**
 * 回溯性引用的信号词 —— 出现即视为「在引用旧版错误并声明已更正」，不报失效。
 * 例：`> 上一版这里写了 check-ui-three-fixes —— 这四个脚本在当前仓库里不存在`
 */
const RECALL = /上一版|前一版|旧版|初稿|曾经写|原先写|已换成|已改为|已撤|已失效|不存在|现在这个数是|更正|实为|实际是/;

/** 修订记录段落的关键词 —— 这些段落跳过失效事实检查 */
const REV_SECTION = /修订记录|修订历史|变更记录/;

/**
 * 统一的换行拆分。
 * 【必用这个，别直接 split('\n')】文档是 CRLF 写的，行尾会留一个 `\r`；
 * JS 正则的 `.` 不匹配 `\r`，所以 `^##\s+(.*)$` 这类锚定正则会对 CRLF 行**静默失配**，
 * ——第一版就是这么漏掉「修订记录」段的（25 个报错里 10 个假阳性全是这个根因）。
 */
function splitLines(text) {
  return text.split(/\r?\n/);
}

/** 行数缓存 */
const lineCache = new Map();
function lineCount(rel) {
  if (lineCache.has(rel)) return lineCache.get(rel);
  const abs = join(ROOT, rel);
  let n = -1;
  try {
    if (existsSync(abs) && statSync(abs).isFile()) {
      n = readFileSync(abs, 'utf8').split('\n').length;
    }
  } catch {
    n = -1;
  }
  lineCache.set(rel, n);
  return n;
}

/**
 * 把每行标成「参与检查 / 不参与检查」。
 * 返回 { body: 剥了围栏的行, live: 每行是否参与失效事实检查 }
 */
function maskLines(lines) {
  let inFence = false;
  let inRev = false;
  const body = [];
  const live = [];
  for (const raw of lines) {
    const line = raw.replace(/\r$/, ''); // CRLF 兜底（splitLines 已处理，这里双保险）
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      body.push('');
      live.push(false);
      continue;
    }
    if (inFence) {
      body.push('');
      live.push(false);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) inRev = h[1].length <= 2 && REV_SECTION.test(h[2]);
    body.push(line);
    live.push(!inRev);
  }
  return { body, live };
}

/**
 * 从 markdown 里抠出所有「路径 + 可选行号」引用。
 * 认三种形态：
 *   src/agent.mjs:1094
 *   agent.mjs:1804
 *   scripts/check-x.mjs（无行号）
 *   `src/compress.mjs:1102-1110`（区间取结束行核）
 */
function extractRefs(text) {
  const refs = [];
  // 只认本仓库的三种前缀 + 白名单裸名，避免把 dsh/pi 的外部文件误判成缺失
  const re = /(?<![\w/.-])((?:src|scripts|docs)\/[A-Za-z0-9_.\-]+\.(?:mjs|js|md))(?::(\d+)(?:-(\d+))?)?/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    refs.push({ raw: m[0], path: m[1], line: m[2] ? Number(m[2]) : null, end: m[3] ? Number(m[3]) : null });
  }
  const reBare = /(?<![\w/.-])([A-Za-z0-9_.\-]+\.mjs):(\d+)/g;
  while ((m = reBare.exec(text)) !== null) {
    const mapped = BARE[m[1]];
    if (mapped) refs.push({ raw: m[0], path: mapped, line: Number(m[2]), end: null });
  }
  return refs;
}

/** 已知失效的旧事实 —— 出现即报 */
const STALE = [
  { pat: /check-ui-three-fixes/, why: '该脚本不存在（早前凭记忆写的）' },
  { pat: /check-hub-by-file/, why: '该脚本不存在' },
  { pat: /check-readonly-command-detect/, why: '该脚本不存在' },
  { pat: /check-tool-protocol/, why: '该脚本不存在（真名 check-tool-start-pair）' },
  { pat: /check-compress-fileops/, why: '已改名为 check-write-track' },
  { pat: /38836/, why: '旧字符数，实测 38820' },
  { pat: /32896/, why: '旧字符数，实测 32880' },
  { pat: /TOOL_OUT_TURN_BUDGET\s*=\s*120000/, why: '实际是 0（主人要求关闸）' },
  { pat: /事件类型写?「?54\s*种」?/, why: '实际 62 种' },
];

/**
 * 找引用所在行，判断它是不是「待建」项。
 * 依次试三种范围，任一命中即算待建：
 *   ① 整个 markdown 表格块（验收表是 `| 脚本 | 条数 | 项 | 待建 |` 分四列写的）
 *   ② 所在小节（到下一个 `## ` 标题为止）——`**验收**（scripts/x.mjs，6 条）` 这类分点写法
 *   ③ 原文别处有过「x.mjs ... 待建」的登记（全文档级，兜底）
 */
function isPending(lines, lineIdx, pendingSet, raw) {
  if (lineIdx >= 0) {
    const isRow = (s) => /^\s*\|/.test(s);
    // ① 表格块
    if (isRow(lines[lineIdx])) {
      let lo = lineIdx;
      let hi = lineIdx;
      while (lo > 0 && isRow(lines[lo - 1])) lo -= 1;
      while (hi < lines.length - 1 && isRow(lines[hi + 1])) hi += 1;
      for (let i = lo; i <= hi; i++) if (NEW_MARKERS.some((k) => lines[i].includes(k))) return true;
    }
    // ② 所在小节
    let lo = lineIdx;
    while (lo > 0 && !/^#{1,6}\s/.test(lines[lo - 1])) lo -= 1;
    let hi = lineIdx;
    while (hi < lines.length - 1 && !/^#{1,6}\s/.test(lines[hi + 1])) hi += 1;
    for (let i = lo; i <= hi; i++) if (NEW_MARKERS.some((k) => lines[i].includes(k))) return true;
  }
  // ③ 全文档登记表兜底
  if (pendingSet.has(raw)) return true;
  // ④ 已知待建名单（验收表里登记、本轮还没写出来的）
  if (PENDING_KNOWN.has(raw) || PENDING_KNOWN.has(basename(raw))) return true;
  return false;
}

/**
 * 扫一遍全文，收集「同一条目/表格行/小节里既提到某脚本、又标了待建」的脚本名。
 * 这样验收小节里单点提到 `check-x.mjs` 时，也能靠文末验收总表的「待建」救回来。
 */
function collectPendingNames(text) {
  const set = new Set();
  const rows = splitLines(text).filter((l) => /^\s*\|/.test(l) && NEW_MARKERS.some((k) => l.includes(k)));
  for (const row of rows) {
    for (const m of row.matchAll(/(?:src|scripts|docs)\/[A-Za-z0-9_.\-]+\.(?:mjs|js|md)|([A-Za-z0-9_.\-]+\.mjs)/g)) {
      set.add(m[0]);
    }
  }
  return set;
}

const docs = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_DOCS;
const problems = [];
let checked = 0;

for (const doc of docs) {
  const abs = join(ROOT, doc);
  if (!existsSync(abs)) {
    problems.push(`✗ [文件缺失] ${doc} —— 要核对的文档自己不存在`);
    continue;
  }
  const lines = splitLines(readFileSync(abs, 'utf8'));
  const { body, live } = maskLines(lines);
  const scanText = body.join('\n');
  const pendingSet = collectPendingNames(scanText);

  // 1. 路径/行号引用（围栏内的不算）
  for (const r of extractRefs(scanText)) {
    /* 【2026-11-27 修·占位符不是引用】文档里用 `scripts/xxx.mjs` 这种写法举例（教人怎么核脚本），
     * 它不是真路径。以前会被当成「引用了一个不存在的文件」报红 —— 那是判据在罚举例的人。 */
    if (/xxx|…|<[^>]*>/.test(String(r.path || ''))) continue;
    checked += 1;
    const n = lineCount(r.path);
    if (n < 0) {
      const lineIdx = body.findIndex((l) => l.includes(r.raw));
      if (!isPending(lines, lineIdx, pendingSet, r.raw) && !isPending(lines, lineIdx, pendingSet, basename(r.path))) {
        problems.push(`✗ [文件不存在] ${doc}: ${r.raw}`);
      }
      continue;
    }
    const target = r.end ?? r.line;
    if (target !== null && target > n) {
      problems.push(`✗ [行号越界] ${doc}: ${r.raw} —— 该文件只有 ${n} 行`);
    }
  }

  // 2. 失效旧事实（修订记录段、围栏内、以及回溯性引用都不算）
  for (const s of STALE) {
    for (let i = 0; i < lines.length; i++) {
      if (!live[i]) continue;
      if (!s.pat.test(lines[i])) continue;
      // 同一句话里带了回溯信号词 → 是在记录旧错，不是还在用旧错。
      // 也看前后各 2 行：常见写法是「> 旧文照抄」+ 下一行「**现在这个数是 0**」两行连用。
      let recalled = RECALL.test(lines[i]);
      if (!recalled) {
        for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 2); j++) {
          if (live[j] && RECALL.test(lines[j])) { recalled = true; break; }
        }
      }
      if (recalled) continue;
      problems.push(`✗ [失效事实] ${doc}:${i + 1} 出现「${s.pat.source}」—— ${s.why}`);
      break; // 同一个失效事实在同一文档里只报一次
    }
  }
}

// 3. 单独核「回归必跑」清单里的脚本是否都存在（这条最容易凭记忆错）
const REGRESSION = [
  'check-tool-registry', 'check-tool-call-slim', 'check-tool-start-pair', 'check-tool-deferral',
  'check-tool-out-budget', 'check-tool-naming', 'check-order-quiet',
  'check-steer-dedupe', 'check-steer-position', 'check-steer-history-dom',
  'check-compress', 'check-compress-breaker', 'check-compress-verbatim', 'check-compress-silent',
  'check-log-react', 'check-live-render-dom', 'check-tool-hub-leak',
];
for (const name of REGRESSION) {
  const p = join(ROOT, 'scripts', name + '.mjs');
  if (!existsSync(p)) problems.push(`✗ [回归清单失效] scripts/${name}.mjs 不存在`);
}

// 输出
console.log('计划书事实核对');
console.log('='.repeat(56));
console.log(`核对的文档：${docs.length} 个`);
console.log(`路径/行号引用：${checked} 处`);
console.log(`回归脚本：${REGRESSION.length} 个`);
console.log('-'.repeat(56));
if (!problems.length) {
  console.log('✓ 全部通过：没有越界行号、没有不存在的文件、没有失效旧事实');
  process.exit(0);
}
for (const p of problems) console.log(p);
console.log('-'.repeat(56));
console.log(`共 ${problems.length} 个问题`);
process.exit(1);
