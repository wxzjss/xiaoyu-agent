/**
 * 门禁：读文件分流 —— 小文件直读，大文件派 1~N 个子 Agent 分块读完再汇报。
 *
 * 主人 2026-12-28 原话：
 *   「要求读文件，小文件可以直接读取，大文件按程度分一个或多个子Agent读取后总结汇报给主智能体。」
 *
 * 守七件事：
 *   ① planReadSplit 分档：≤1 页 → 不分流；2~3 页 → 1 个子 Agent；更多页 → 多个（≤ MAX_WORKERS），
 *      且所有子 Agent 的区间首尾相接、不重不漏、正好盖满全文。
 *   ② 走真 read_file：小文件（3000 字）直接给原文，不派子 Agent。
 *   ③ 走真 read_file：大文件（100000 字）走分流，派多个子 Agent，返回的是摘要头 + 各段汇报；
 *      每个子 Agent 拿到的任务里写清了 path、offset 起止、每次 limit。
 *   ④ 显式带 offset/limit 读大文件 → 给原文那一段，不派子 Agent（「我要原文」的逃生门）。
 *   ⑤ READ_SPLIT=0 → 关掉分流，退回正常分页。
 *   ⑥ 子 Agent 内部（subagentDepth>0）不再分流 —— 防无限套娃。
 *   ⑦ 子 Agent 全失败 → 退回正常分页，不报错、不空手。
 *
 * 跑法：node scripts/check-read-split.mjs
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const t = makeChecker('读文件分流（大文件派子 Agent 读完汇报）');

console.log('\n── ① planReadSplit：按程度分档 ──');
{
  const { planReadSplit, MAX_WORKERS, SINGLE_WORKER_PAGES } = await import('../src/read-split.mjs');
  const P = 16000;
  const small = planReadSplit(3000, P);
  t.ok('1a. 3000 字（小文件）→ 不分流', small.needed === false && small.workers.length === 0);

  const one = planReadSplit(16001, P);
  t.ok('1b. 16001 字（2 页）→ 分 1 个子 Agent', one.needed === true && one.workers.length === 1, JSON.stringify(one.workers));
  t.ok('1c. 这 1 个覆盖 0~16001', one.workers[0].start === 0 && one.workers[0].end === 16001);

  const three = planReadSplit(16000 * 3, P);
  t.ok('1d. 3 页 → 仍只分 1 个（SINGLE_WORKER_PAGES=' + SINGLE_WORKER_PAGES + '）', three.workers.length === 1 && three.workers[0].end === 48000);

  for (const [total, label] of [[16000 * 4, '4 页'], [16000 * 10, '10 页'], [16000 * 30, '30 页']]) {
    const p = planReadSplit(total, P);
    const ws = p.workers;
    t.ok('1e-' + label + '. 分了多个子 Agent（2~' + MAX_WORKERS + '）', ws.length >= 2 && ws.length <= MAX_WORKERS, 'n=' + ws.length);
    t.ok('1e-' + label + '. 区间首尾相接、正好盖满全文',
      ws[0].start === 0 && ws[ws.length - 1].end === total
      && ws.every((w, i) => w.start < w.end && (i === 0 || ws[i - 1].end === w.start)),
      JSON.stringify(ws.map((w) => [w.start, w.end])));
    t.ok('1e-' + label + '. 页号连续', ws.every((w, i) => i === 0 || ws[i - 1].toPage + 1 === w.fromPage));
  }
}

const { runTool } = await import('../src/tools.mjs');
const { __setSplitRunnerForTest, __resetSplitRunnerForTest } = await import('../src/read-split.mjs');
const { _clearAll } = await import('../src/read-track.mjs');
const { bumpSubagentDepth, dropSubagentDepth } = await import('../src/tools.mjs');

const pick = (r) => (typeof r === 'string' ? r : String((r && (r.output ?? r.text ?? r.content)) || ''));
const jn = path.join;
const tmpDir = jn(os.tmpdir(), '_gate_split_' + Date.now());
await fsp.mkdir(tmpDir, { recursive: true });
const smallPath = jn(tmpDir, 'small.txt');
const bigPath = jn(tmpDir, 'big.txt');
await fsp.writeFile(smallPath, 'S'.repeat(3000), 'utf8');
await fsp.writeFile(bigPath, 'B'.repeat(100000), 'utf8');

const calls = [];
__setSplitRunnerForTest(async (opts) => {
  calls.push(opts);
  const m = /offset=(\d+)/.exec(opts.task);
  return { ok: true, text: '【摘要】这一段从 ' + (m ? m[1] : '?') + ' 开始，共 ' + opts.task.length + ' 字任务描述。', rounds: 2, tools: 1 };
});

try {
  console.log('\n── ② 小文件：直接读原文，不派子 Agent ──');
  {
    calls.length = 0;
    _clearAll();
    const r = pick(await runTool('read_file', { path: smallPath }, '__gate_split__'));
    t.ok('2a. 3000 字小文件直接返回原文', r.includes('SSSSSSSSSS') && r.length >= 3000, 'len=' + r.length);
    t.ok('2b. 没走摘要头', !r.includes('已读完并汇总'));
    t.ok('2c. 没有派子 Agent', calls.length === 0, 'calls=' + calls.length);
  }

  console.log('\n── ③ 大文件：派多个子 Agent 分块读，只回摘要 ──');
  {
    calls.length = 0;
    _clearAll();
    const r = pick(await runTool('read_file', { path: bigPath }, '__gate_split__'));
    t.ok('3a. 返回里有摘要头「已读完并汇总」', r.includes('已读完并汇总'), r.slice(0, 120));
    t.ok('3b. 摘要头写明全文 100000 字 / 页数 / 子 Agent 数', /100000 字/.test(r) && /个子 Agent/.test(r), r.slice(0, 160));
    t.ok('3c. 派了多个子 Agent（≥2）', calls.length >= 2, 'calls=' + calls.length);
    t.ok('3d. 子 Agent 的汇报被拼进来', r.includes('【摘要】'));
    t.ok('3e. 返回的不是 10 万字原文', r.length < 60000, 'len=' + r.length);
    t.ok('3f. 每个子 Agent 任务都写清了绝对路径', calls.every((c) => c.task.includes(bigPath)));
    t.ok('3g. 任务里写清了 offset 与 limit', calls.every((c) => /offset=\d+/.test(c.task) && /limit=\d+/.test(c.task)));
    t.ok('3h. 任务要求「总结汇报」且限字数', calls.every((c) => /总结汇报/.test(c.task) && /1500 字/.test(c.task)));
    t.ok('3i. 子 Agent 只读不写（allowWrite:false）', calls.every((c) => c.allowWrite === false));
    t.ok('3j. 每个子 Agent 都有轮数上限与超时', calls.every((c) => Number.isFinite(c.maxRounds) && c.maxRounds > 0 && Number.isFinite(c.timeoutMs)));
    t.ok('3k. 主智能体拿到的是摘要不是原文（不含 100000 个 B）', !r.includes('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'));
  }

  console.log('\n── ④ 逃生门：带 offset/limit = 我要原文这一段 ──');
  {
    calls.length = 0;
    _clearAll();
    const r = pick(await runTool('read_file', { path: bigPath, offset: 0, limit: 2000 }, '__gate_split__'));
    t.ok('4a. 带 limit → 直接给原文', r.includes('BBBBBBBB') && r.length > 1500);
    t.ok('4b. 不派子 Agent', calls.length === 0, 'calls=' + calls.length);
    calls.length = 0;
    const r2 = pick(await runTool('read_file', { path: bigPath, offset: 20000 }, '__gate_split__'));
    t.ok('4c. 带 offset → 直接给原文那一段', r2.includes('BBBBBBBB'));
    t.ok('4d. 带 offset 也不派子 Agent', calls.length === 0, 'calls=' + calls.length);
  }

  console.log('\n── ⑤ READ_SPLIT=0：整体关掉 ──');
  {
    calls.length = 0;
    _clearAll();
    process.env.READ_SPLIT = '0';
    const r = pick(await runTool('read_file', { path: bigPath }, '__gate_split__'));
    delete process.env.READ_SPLIT;
    t.ok('5a. 关掉后走旧分页（有页眉「第 0~」）', /\[第 0~\d+ 字 \/ 全文共 100000 字\]/.test(r), r.slice(0, 80));
    t.ok('5b. 关掉后不派子 Agent', calls.length === 0, 'calls=' + calls.length);
  }

  console.log('\n── ⑥ 子 Agent 内部不再分流（防套娃） ──');
  {
    calls.length = 0;
    _clearAll();
    bumpSubagentDepth();
    let r = '';
    try {
      r = pick(await runTool('read_file', { path: bigPath }, '__gate_split__'));
    } finally {
      dropSubagentDepth();
    }
    t.ok('6a. 子 Agent 读大文件走正常分页', /\[第 0~\d+ 字 \/ 全文共 100000 字\]/.test(r), r.slice(0, 80));
    t.ok('6b. 子 Agent 不再派子 Agent', calls.length === 0, 'calls=' + calls.length);
  }

  console.log('\n── ⑦ 子 Agent 全失败 → 退回正常分页 ──');
  {
    calls.length = 0;
    _clearAll();
    __setSplitRunnerForTest(async () => ({ ok: false, text: '没起来' }));
    const r = pick(await runTool('read_file', { path: bigPath }, '__gate_split__'));
    t.ok('7a. 全失败不报错，退回正常分页', /\[第 0~\d+ 字 \/ 全文共 100000 字\]/.test(r), r.slice(0, 80));
    t.ok('7b. 退回的是原文第一页', r.includes('BBBBBBBB'));
  }

  console.log('\n── ⑧ 部分失败：成了的照样汇总，失败的标出来 ──');
  {
    let n = 0;
    __setSplitRunnerForTest(async (opts) => {
      n++;
      return n === 1 ? { ok: true, text: '第一段摘要' } : { ok: false, text: '读不动' };
    });
    _clearAll();
    const r = pick(await runTool('read_file', { path: bigPath }, '__gate_split__'));
    t.ok('8a. 有一份成功就返回汇总', r.includes('已读完并汇总') && r.includes('第一段摘要'), r.slice(0, 120));
    t.ok('8b. 失败那段标明「没读成」', r.includes('没读成'));
  }
} finally {
  __resetSplitRunnerForTest();
  await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
}

console.log('\n── ⑨ 源码层：read_file 里真的接了分流、工具说明写了分流 ──');
{
  const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'tools.mjs'), 'utf8');
  const at = src.indexOf("name: 'read_file'");
  const next = src.indexOf("name: 'write_file'", at);
  const block = src.slice(at, next);
  t.ok('9a. read_file 里动态引入 read-split 并调 splitReadWithSubagents', block.includes("import('./read-split.mjs')") && block.includes('splitReadWithSubagents'));
  t.ok('9b. 只在默认调用（off===0 && limRaw===0）时分流', /off === 0 && limRaw === 0/.test(block));
  t.ok('9c. 有 subagentDepth() === 0 的防套娃闸', /subagentDepth\(\) === 0/.test(block));
  t.ok('9d. 有 READ_SPLIT 关闭开关', /READ_SPLIT/.test(block));
  t.ok('9e. 工具说明写明了「大文件派子 Agent 总结汇报」', /大文件会自动按页分块派/.test(block) && /总结汇报/.test(block));
  t.ok('9f. 工具说明写明带 offset/limit 直接给原文', /直接给你原文那一段/.test(block));
}

t.done();
