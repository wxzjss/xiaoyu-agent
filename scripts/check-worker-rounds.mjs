/**
 * check-worker-rounds.mjs —— 子Agent 轮数规则的门禁（2026-11-24 主人钦点）
 *
 * 主人原话：
 *   「子Agent 的 40 轮上限就停改为不设上限，但每 40 轮系统提醒该子Agent
 *     必须汇报一次进度，如果没汇报那就 50 轮时再提醒一次，以此类推，直到汇报为止」
 *
 * 这条规矩有四个环节，缺一环就等于没实现：
 *   ① team.mjs 的 clampWorkerRounds 不再往 40 封顶（传多大就是多大，不传是 Infinity）
 *   ② subagent.mjs 里真有「第 40 轮塞一条催进度」的注入点，且只在真不设上限时才触发
 *   ③ 她交进度那段话**不许被当成收工返回**（截住 → 收下 → 塞「接着干」→ continue）
 *   ④ 催了没停手要顺延 10 轮再催（40 → 50 → 60…），不能原地不动变成只催一次
 *
 * 为什么用文本断言而不是跑真机：
 *   这四条全在「第 40 轮」才生效 —— 真跑一遍要 40 次上游调用的钱和时间。
 *   上一版把 40 写成硬封顶就是因为没人验证过这条路的语义。语义用源码钉住。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextReportAskAfter, WORKER_REPORT_FIRST_ROUND, WORKER_REPORT_RETRY_STEP } from '../src/subagent.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

const results = [];
const ok = (name, pass, detail) => results.push({ name, pass: !!pass, detail: String(detail || '') });

/* ── ① team.mjs：不再封顶 ─────────────────────────────────────── */
{
  const src = read('src/team.mjs');
  ok('team.mjs 里不再有 40 轮硬封顶常量', !/MAX_WORKER_ROUNDS\s*=\s*40/.test(src),
    /MAX_WORKER_ROUNDS/.test(src) ? '还留着 MAX_WORKER_ROUNDS' : '已移除');

  const fn = src.slice(src.indexOf('function clampWorkerRounds'), src.indexOf('}', src.indexOf('function clampWorkerRounds')) + 1);
  ok('clampWorkerRounds 没传值 → Infinity（不设上限）', /return\s+Infinity/.test(fn), fn.split('\n').find((l) => /return/.test(l)) || '');
  ok('clampWorkerRounds 不再做 Math.min 封顶', !/Math\.min/.test(fn), /Math\.min/.test(fn) ? '还有 Math.min' : '无');
}

/* ── ② subagent.mjs：第 40 轮有注入点，且受「不设上限」开关保护 ── */
{
  const src = read('src/subagent.mjs');
  ok('有「首次催汇报轮次 = 40」的常量', /REPORT_FIRST_ROUND\s*=\s*40/.test(src), '');
  ok('有「没汇报就顺延 10 轮」的步长', /REPORT_RETRY_STEP\s*=\s*10/.test(src), '');
  ok('注入点在轮循环里按 nextReportAsk 触发', /round\s*===\s*nextReportAsk/.test(src), '');
  ok('注入只在「本轮不设上限」时才生效', /!Number\.isFinite\(maxRounds\)/.test(src), '');
  /* 按语义切：从注入点那句 if 开始，到她 push 完 messages 为止。
   * 不用「字符数跳 N」—— 那种写法等于在记「现在注释有多长」，加一行注释就红。 */
  {
    const from = src.indexOf('round === nextReportAsk');
    const to = from > 0 ? src.indexOf('催她交一次进度', from) : -1;
    const seg = from > 0 && to > from ? src.slice(from, to) : '';
    ok('注入点确实在轮循环开头（能找到注入语句）', seg.length > 0, seg.length ? '定位成功' : '定位失败');
    ok('注入的是一条 role:user 的消息（不塞进去等于没催）', /role:\s*'user'/.test(seg),
      /role:\s*'user'/.test(seg) ? '' : '注入段落里没有 role:user');
  }
  ok('注入文案明确「这是进度汇报、不是收工」', /不是收工|进度汇报，不是/.test(src), '');
}

/* ── ③ 交上来的进度不许当收工返回 ─────────────────────────────── */
{
  const src = read('src/subagent.mjs');
  const at = src.indexOf('if (reportPending) {');
  ok('「说完了」分支里有 reportPending 拦截', at > 0, at > 0 ? '找到拦截点' : '没找到');
  if (at > 0) {
    const seg = src.slice(at, at + 2600);
    ok('拦截段里 continue（不返回，她接着干）', /\bcontinue\b/.test(seg), '');
    ok('拦截段里把进度补进 messages（她自己记得说过什么）', /messages\.push/.test(seg), '');
    ok('拦截段里发了「接着干」的指令', /接着干/.test(seg), '');
    ok('拦截段把进度记进 progressReports（收工无话时兜底）', /progressReports\.push/.test(seg), '');
    /* 顺序：拦截必须在 return 之前，否则那段进度已经被当结论交出去了 */
    const retAt = src.indexOf("lastSaid = __finalText", at);
    ok('拦截位置在「正常收工 return」之前', retAt > at, retAt > at ? '顺序正确' : '拦截晚了');
  }
}

/* ── ④ 催了没停手 → 顺延，而不是只催一次 ─────────────────────── */
{
  const src = read('src/subagent.mjs');
  const at = src.indexOf('催了但她没停手');
  ok('有「催了没停手」的处理分支', at > 0, at > 0 ? '找到' : '没找到 —— 会被只催一次');
  if (at > 0) {
    const seg = src.slice(at, at + 900);
    ok('该分支把 nextReportAsk 往后推（50、60…）', /nextReportAsk\s*=/.test(seg), '');
    /* 【2026-11-30 改判据·别锁死常量名】
     *
     * 原来查的是常量字面量 `REPORT_RETRY_STEP`。可「顺延步长」后来包成了
     * `reportRetryStep()`（`envInt(process.env.SUB_REPORT_RETRY_STEP, WORKER_REPORT_RETRY_STEP)`）
     * —— 为的是让门禁能把它调小，不然一轮真催汇报要跑 40 轮、几十分钟。
     * 产品更好用了，门禁却因为段里找不到那个大写常量而红。
     *
     * 这已是同形第 4 次（check-plan-doing、check-tool-out-budget、
     * check-turn-hint-retire 都栽过）。按第 18 条守语义：
     * 分支里必须**真去取步长**（常量名或函数名都算），不能退化成写死的数字。
     */
    ok('该分支真去取顺延步长（常量或 reportRetryStep()）',
      /REPORT_RETRY_STEP|reportRetryStep\s*\(/.test(seg),
      '段里得出现取步长的动作');
    /* 反向：不许在这条分支里写死 `+ 10` —— 那样 SUB_REPORT_RETRY_STEP 就失效了 */
    ok('该分支没有把 10 写死（必须走可配置的步长）',
      !/reportAskedAt\s*\+\s*10\b/.test(seg), '写死会让门禁的调速开关失效');
  }
}

/* ── ④b 轮次算术（真跑函数，不是看字符串）────────────────────── */
{
  /* 默认值就是主席钦定的那两个数 */
  ok('首次催汇报是第 40 轮', WORKER_REPORT_FIRST_ROUND === 40, String(WORKER_REPORT_FIRST_ROUND));
  ok('没汇报的顺延步长是 10 轮', WORKER_REPORT_RETRY_STEP === 10, String(WORKER_REPORT_RETRY_STEP));

  /* 关键序列：催了不交 → 40、50、60、70 一路催下去 */
  let idx = WORKER_REPORT_FIRST_ROUND - 1;               // 第 40 轮（0 基 39）
  const asked = [];
  for (let i = 0; i < 5; i++) {
    asked.push(idx + 1);                                 // 记「第几轮」在催
    idx = nextReportAskAfter(idx, 'ignored');
  }
  ok('催了不交 → 40/50/60/70/80 一路催', asked.join(',') === '40,50,60,70,80', asked.join(','));

  /* 交了 → 重新按 40 起算：第 40 轮交了，下一次是第 80 轮 */
  ok('交了进度 → 下一次再催是第 80 轮', nextReportAskAfter(39, 'reported') + 1 === 80,
    '第 ' + (nextReportAskAfter(39, 'reported') + 1) + ' 轮');

  /* 第 50 轮交了 → 第 90 轮 */
  ok('第 50 轮交了 → 第 90 轮再催', nextReportAskAfter(49, 'reported') + 1 === 90,
    '第 ' + (nextReportAskAfter(49, 'reported') + 1) + ' 轮');

  /* 边界：垃圾输入不许算出负数轮次 */
  ok('round 传垃圾 → 回到第 40 轮（不崩）', nextReportAskAfter(NaN, 'ignored') === 39, String(nextReportAskAfter(NaN, 'ignored')));
}

/* ── ⑤ 工具说明不许再写「硬上限 40」 ──────────────────────────── */
{
  const src = read('src/tools.mjs');
  ok('tools.mjs 里没有「系统硬上限 40」的说明', !/硬上限\s*40/.test(src),
    /硬上限\s*40/.test(src) ? '还有残留' : '已清');
  ok('tools.mjs 说明里提到「不设上限」', /不设上限/.test(src), '');
}

/* ── ⑥ 别把「封顶」重新捡回来 ─────────────────────────────────── */
{
  const sub = read('src/subagent.mjs');
  ok('subagent 默认轮数仍是 Infinity', /DEFAULT_MAX_ROUNDS\s*=\s*Infinity/.test(sub), '');
  ok('team.mjs 续跑路径传的仍是 Infinity', /maxRounds:\s*Infinity/.test(read('src/team.mjs')), '');
}

const bad = results.filter((r) => !r.pass);
console.log(`── worker-rounds / 子Agent 轮数规则：${results.length - bad.length}/${results.length} ──`);
for (const r of results) {
  console.log(`  ${r.pass ? '[ok]' : '[FAIL]'} ${r.name}${r.detail ? '  ' + r.detail : ''}`);
}
process.exit(bad.length ? 1 : 0);