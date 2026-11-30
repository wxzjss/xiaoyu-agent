/**
 * check-worker-report-nudge.mjs —— 真机验「不设上限，但定期催汇报」这条链路
 * （2026-11-24 主人钦点）
 *
 * 光看源码断言不够：这条规矩最危险的失败形态不是「不催」，而是
 * **催出来的那段进度被当成整趟结论返回** —— 主智能体收到「干到一半」的交代，
 * 以为它收工了，把没干完的活当成功收下。这种错不会报错，只会让活烂在那儿。
 *
 * 所以真跑一趟（隔离实例 + 夹具假模型，不碰正式数据、不烧真 token）：
 *   · SUB_REPORT_FIRST_ROUND=3 / SUB_REPORT_RETRY_STEP=2
 *     —— 形状跟生产环境的 40/10 完全一致，只是压小了好跑；
 *   · XY_TEST_TOOL_ROUNDS=6 —— 让她前 6 轮一直在调工具（模拟闷头干活）；
 *   · 主轮第一次请求回一次 spawn_worker，把派活链路打通。
 *
 * 断言：
 *   ① 主轮真把活派出去了
 *   ② 子Agent 真被催了（进度里有「催她交一次进度」）
 *   ③ 催完之后**没有立刻收工**（轮数越过第 3 轮）—— 这就是那条最危险的错
 *   ④ 最终交回的东西不是空
 *   ⑤ 【2026-11-30 加】压小的开关**真的被源码读了**
 *      —— 这条是血出来的：`SUB_REPORT_FIRST_ROUND` 曾全库没人读，
 *      门禁一直在跑生产的 40 轮，而夹具只跑 7 轮 → ② 永远红，
 *      看着像「文案对不上」，实际是这条链路从来没被验证过。
 */
import { startIsolated } from './_test-instance.mjs';
import { reportFirstRound, reportRetryStep, WORKER_REPORT_FIRST_ROUND, WORKER_REPORT_RETRY_STEP } from '../src/subagent.mjs';

let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ✔ ' + n); } else { fail++; console.log('  ✘ ' + n + (x ? '  → ' + x : '')); } };

process.env.SUB_REPORT_FIRST_ROUND = '3';
process.env.SUB_REPORT_RETRY_STEP = '2';
process.env.XY_TEST_TOOL_ROUNDS = '6';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const inst = await startIsolated({ browser: false });
const base = inst.base;
console.log('子Agent 定期催汇报（隔离实例 ' + base + '）');

/**
 * ⑤ 压小的开关必须真的生效。
 *
 * 【2026-11-30 加·这条血出来的】
 * 这个门禁从第一版就在设 `SUB_REPORT_FIRST_ROUND=3`，注释写着「压小了好跑」，
 * 而源码**压根没读这个名字** —— 它一直按生产值 40 跑，夹具只跑 7 轮，
 * 于是「催汇报」永远不会发生，② 永远红。这一红挂了很久，一直被当成
 * 「门禁文案过严」或「实现文案改过」。
 *
 * 所以这里不只验行为，还要验「参数真的被吃进去了」：
 * 设了 3 就必须读到 3、没设就必须回 40。任何一头不对，说明读取那一环又断了。
 */
{
  const isNum = (v) => Number.isFinite(v) && Number.isInteger(v) && v >= 1;
  ok('⑤a 门禁压小的首催轮真的被源码读到了（当前 3）', reportFirstRound() === 3,
    '实际读到 ' + reportFirstRound() + '（说明 SUB_REPORT_FIRST_ROUND 又没人读了）');
  ok('⑤b 门禁压小的顺延步长真的被源码读到了（当前 2）', reportRetryStep() === 2,
    '实际读到 ' + reportRetryStep() + '（说明 SUB_REPORT_RETRY_STEP 又没人读了）');
  ok('⑤c 生产默认值没被带歪（首催 40 / 步长 10）',
    WORKER_REPORT_FIRST_ROUND === 40 && WORKER_REPORT_RETRY_STEP === 10,
    WORKER_REPORT_FIRST_ROUND + ' / ' + WORKER_REPORT_RETRY_STEP);
  /* 没设环境变量时必须回生产值 —— 直接验纯函数，别去动当前进程的 env */
  const saved = { a: process.env.SUB_REPORT_FIRST_ROUND, b: process.env.SUB_REPORT_RETRY_STEP };
  delete process.env.SUB_REPORT_FIRST_ROUND;
  delete process.env.SUB_REPORT_RETRY_STEP;
  ok('⑤d 没设环境变量时回生产值 40/10',
    reportFirstRound() === 40 && reportRetryStep() === 10,
    reportFirstRound() + ' / ' + reportRetryStep());
  /* 空串 / 垃圾值也必须回生产值，不能变成 0（那会第一次就催，白炸一轮） */
  process.env.SUB_REPORT_FIRST_ROUND = '   ';
  process.env.SUB_REPORT_RETRY_STEP = 'abc';
  ok('⑤e 空串和垃圾值回生产值，不会变成 0 或 NaN',
    reportFirstRound() === 40 && reportRetryStep() === 10,
    reportFirstRound() + ' / ' + reportRetryStep());
  /* 还原成压小值 —— 后面的行为断言还要靠它 */
  process.env.SUB_REPORT_FIRST_ROUND = saved.a ?? '3';
  process.env.SUB_REPORT_RETRY_STEP = saved.b ?? '2';
  ok('⑤f 还原后又是压小值', isNum(reportFirstRound()) && reportFirstRound() === 3,
    '实际 ' + reportFirstRound());
}

try {
  const mk = await (await fetch(base + '/api/sessions/new', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '催汇报验证' }),
  })).json();
  const sid = mk?.session?.id || mk?.id;
  ok(!!sid, '建了测试会话 ' + (sid || '(失败)'));

  /* 打开团队模式（按会话生效）—— spawn_worker 只在团队模式下拉得起来 */
  const feat = await (await fetch(base + '/api/features/set', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'team', sessionId: sid, enabled: true }),
  })).json().catch(() => ({}));
  ok(feat && feat.ok !== false, '开了团队模式 ' + JSON.stringify(feat).slice(0, 100));

  /* 主轮发一句话 —— 夹具会让主轮的第一个请求回 spawn_worker */
  const send = await fetch(base + '/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: sid, message: '派个小鲸把这件事做完' }),
    signal: AbortSignal.timeout(120000),
  }).catch(() => null);
  ok(!!send && send.ok, '主轮发话成功 ' + (send ? send.status : 'no-response'));

  /* 等：主轮派活 → 子Agent 跑 ≥4 轮 → 收尾 */
  let list = [];
  for (let i = 0; i < 120; i++) {
    const w = await (await fetch(base + '/api/team/workers?sessionId=' + encodeURIComponent(sid))).json().catch(() => null);
    list = (w && (w.workers || w.list)) || [];
    const busy = list.some((x) => x && (x.status === 'running' || x.status === 'queued'));
    if (list.length && !busy) break;
    await sleep(500);
  }

  ok('花名册里有这一只（主轮真派出去了）', list.length > 0, '条数 ' + list.length);

  const one = list[0] || {};
  const prog = Array.isArray(one.progress)
    ? one.progress.map((x) => String((x && (x.line || x.text)) || '')).join('\n')
    : String(one.progress || '');
  const rounds = Number(one.rounds || 0);
  const said = String(one.said || '');

  console.log('    状态=' + (one.status || '?') + '  轮数=' + (one.rounds ?? '?') + '  工具=' + (one.tools ?? '?'));
  if (prog) console.log('    进度尾部：' + prog.split('\n').slice(-4).join(' | ').slice(0, 300));

  ok('进度流里出现过「催她交一次进度」', /催她交一次进度/.test(prog), prog ? prog.slice(-160) : '(进度是空的)');
  /* 【核心断言】催发生在第 3 轮。要是那段进度被当成收工返回，轮数会停在 3。 */
  ok('催完之后继续跑（轮数 > 3）', rounds > 3, '停在 ' + rounds + ' 轮');
  ok('最终有交代（said 非空）', said.trim().length > 0, said.slice(0, 140) || '(空)');
} catch (e) {
  fail++;
  console.log('  ✘ 跑挂了：' + (e && e.message ? e.message : e));
} finally {
  try { await inst.stop(); } catch {}
}

console.log('── worker-report-nudge / 子Agent 定期催汇报：' + pass + '/' + (pass + fail) + ' ──');
process.exit(fail ? 1 : 0);