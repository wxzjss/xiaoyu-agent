/**
 * 门禁：持续模式（从 Codex persistent mode 移植）。
 *
 * 主人 2026-12-28 原话：
 *   「把codex的持续模式移植到小鱼Agent，在【打开工作目录】按钮的左侧增加【持续模式】」
 *
 * 守八件事：
 *   ① 按会话开关：默认关；开了能存住；关了清掉；删会话会一起清。
 *   ② 规矩块 persistBlock：没开是空串（不碰既有缓存断言）；开了有【持续模式（开着）】和七条规矩，
 *      含收工信号、不扩大授权、别重复说话、有始有终、等待节奏、有事才说话；
 *      且在 contextMessage 里排在【现在】之前（【现在】必须是最后一块）。
 *   ③ persistDecide 各档：off / go / done（收了工信号或已经收工）/ max（次数到顶）/ budget（时间到顶）。
 *   ④ 记账：markContinue 次数 +1、第一次记开始时间；resetChain 从零重算；
 *      到顶提示只提醒一次。
 *   ⑤ 文案：程序提示一律「（程序提示：…）」口吻（不冒充主人），收工信号与规矩一致。
 *   ⑥ 源码层：server 挂了 /api/persist、四个轮次收尾都调 maybePersistContinue、
 *      主人发话 resetChain、删会话清 persist-on。
 *   ⑦ 前端：顶栏【持续模式】按钮在【打开工作目录】左边，有点击切换、.on 高亮、切会话刷新。
 *   ⑧ 环境变量 PERSIST_MAX_ROUNDS / PERSIST_BUDGET_MINUTES 生效且有兜底。
 *
 * 跑法：node scripts/check-persist.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeChecker } from './_harness_util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const t = makeChecker('持续模式（从 Codex persistent mode 移植）');

const P = await import('../src/persist.mjs');
const agent = await import('../src/agent.mjs');

const SID = '__gate_persist__';

console.log('\n── ① 按会话开关 ──');
{
  P.forgetPersistSession(SID);
  t.ok('1a. 默认关', P.persistOn(SID) === false);
  t.ok('1b. 开：setPersistOn → true', P.setPersistOn(SID, true) === true && P.persistOn(SID) === true);
  t.ok('1c. 别的会话不受影响', P.persistOn(SID + '_other') === false);
  t.ok('1d. 关：setPersistOn → false', P.setPersistOn(SID, false) === false && P.persistOn(SID) === false);
  P.setPersistOn(SID, true);
  P.forgetPersistSession(SID);
  t.ok('1e. 删会话 → 开关清掉', P.persistOn(SID) === false);
}

console.log('\n── ② 规矩块 persistBlock ──');
{
  P.setPersistOn(SID, false);
  t.ok('2a. 没开 → 空串（不改变既有上下文）', P.persistBlock(SID) === '');

  P.setPersistOn(SID, true);
  const b = P.persistBlock(SID);
  t.ok('2b. 开了 → 块标题「【持续模式（开着）】」', b.startsWith('【持续模式（开着）】'));
  for (const [label, kw] of [
    ['主动跟进别瞎忙', '直接有用'],
    ['不扩大授权', '不扩大'],
    ['别重复说话', '别重复说话'],
    ['有始有终', '有始有终'],
    ['等待有节奏', '等待要有节奏'],
    ['有事才说话', '有事才说话'],
    ['收工信号', P.PERSIST_STOP_MARK],
  ]) {
    t.ok('2c.' + label + ' → 有', b.includes(kw));
  }
  t.ok('2d. 带预算状态行', /当前状态：/.test(b) && b.includes('最多 20 次'));

  /* contextMessage 里：开着出现、在【现在】之前；关了不出现 */
  const ctxOn = agent.contextMessage(SID, {});
  t.ok('2e. contextMessage 开着 → 拼进规矩块', ctxOn.includes('【持续模式（开着）】'));
  const atP = ctxOn.indexOf('【持续模式（开着）】');
  const atNow = ctxOn.indexOf('【现在】');
  t.ok('2f. 排在【现在】之前（【现在】必须最后一块）', atP >= 0 && atNow > atP, '持续 ' + atP + ' / 现在 ' + atNow);
  P.setPersistOn(SID, false);
  const ctxOff = agent.contextMessage(SID, {});
  t.ok('2g. contextMessage 关着 → 不出现', !ctxOff.includes('【持续模式（开着）】'));
}

console.log('\n── ③ persistDecide 各档 ──');
{
  const K = '__gate_persist_decide__';
  delete process.env.PERSIST_MAX_ROUNDS;
  delete process.env.PERSIST_BUDGET_MINUTES;
  P.forgetPersistSession(K);
  P.setPersistOn(K, false);
  P.persistResetChain(K);
  t.ok('3a. 没开 → reason=off', P.persistDecide(K, '干完了').reason === 'off');

  P.setPersistOn(K, true);
  P.persistResetChain(K);
  const g = P.persistDecide(K, '干完了');
  t.ok('3b. 开了正常收尾 → go', g.go === true && g.reason === 'go' && g.n === 1);

  const span = P.persistMarkContinue(K);
  t.ok('3c. markContinue 记了次数 1、记了开始时间', span.count === 1 && span.startedAt > 0);
  const g2 = P.persistDecide(K, '又干完一轮');
  t.ok('3d. 一次跟进后 → go，n=2', g2.go === true && g2.n === 2);

  const d = P.persistDecide(K, '都办完了\n' + P.PERSIST_STOP_MARK);
  t.ok('3e. 正文带收工信号 → done、不再续', d.go === false && d.reason === 'done');
  const d2 = P.persistDecide(K, '随便说点什么');
  t.ok('3f. 收工过之后再来 → 仍 done', d2.go === false && d2.reason === 'done');

  /* max：限制 3 次 */
  P.persistResetChain(K);
  process.env.PERSIST_MAX_ROUNDS = '3';
  t.ok('3g. 环境变量生效（maxRounds=3）', P.persistLimits().maxRounds === 3);
  for (let i = 0; i < 3; i++) { P.persistMarkContinue(K); }
  const dm = P.persistDecide(K, '又干完了');
  t.ok('3h. 次数到顶 → max、不再续', dm.go === false && dm.reason === 'max' && dm.n === 3);

  /* budget：60ms 预算，等过去 */
  P.persistResetChain(K);
  process.env.PERSIST_BUDGET_MINUTES = '0.001';
  P.persistMarkContinue(K);
  await new Promise((r) => setTimeout(r, 120));
  const db = P.persistDecide(K, '又干完了');
  t.ok('3i. 时间到顶 → budget、不再续', db.go === false && db.reason === 'budget' && db.leftMin === 0);

  /* resetChain：主人发话从零重算 */
  delete process.env.PERSIST_MAX_ROUNDS;
  delete process.env.PERSIST_BUDGET_MINUTES;
  P.persistResetChain(K);
  const info = P.persistChainInfo(K);
  t.ok('3j. resetChain 后次数/开始时间归零', info.count === 0 && info.startedAt === 0);

  t.ok('3k. 默认预算 20 次 / 30 分钟', P.DEFAULT_MAX_ROUNDS === 20 && P.DEFAULT_BUDGET_MINUTES === 30);
  P.forgetPersistSession(K);
}

console.log('\n── ④ 到顶提示只提醒一次 ──');
{
  const K = '__gate_persist_note__';
  P.setPersistOn(K, true);
  P.persistResetChain(K);
  P.persistMarkContinue(K);
  t.ok('4a. 第一次 → 该提醒', P.persistTakeExhaustedNote(K) === true);
  t.ok('4b. 第二次 → 不重复提醒', P.persistTakeExhaustedNote(K) === false);
  P.forgetPersistSession(K);
}

console.log('\n── ⑤ 文案口吻 ──');
{
  P.setPersistOn(SID, true);
  P.persistResetChain(SID);
  const info = P.persistMarkContinue(SID);
  const cp = P.persistContinuePrompt(SID, info);
  t.ok('5a. 自动跟进提示以「（程序提示：」开头', cp.startsWith('（程序提示：'));
  t.ok('5b. 含第 1 次 / 最多 20 次 / 还剩', cp.includes('第 1 次') && cp.includes('最多 20 次') && cp.includes('还剩'));
  t.ok('5c. 提示收工信号与规矩一致', cp.includes(P.PERSIST_STOP_MARK));
  t.ok('5d. 不出现「主人：」冒充主人说话', !/主人：/.test(cp));

  const ex = P.persistExhaustedNote(SID);
  t.ok('5e. 到顶提示以「（程序提示：」开头、说清已自动跟进次数', ex.startsWith('（程序提示：') && ex.includes('已自动跟进 1 次'));
  t.ok('5f. 到顶提示不冒充主人', !/主人：/.test(ex));
  P.forgetPersistSession(SID);
}

console.log('\n── ⑥ 源码层：server 接线 ──');
{
  const server = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8');
  t.ok('6a. 顶层 import persist.mjs', /from '\.\/persist\.mjs'/.test(server));
  t.ok('6b. 有 GET/POST /api/persist', server.includes("url.pathname === '/api/persist'") && (server.match(/url\.pathname === '\/api\/persist'/g) || []).length >= 2);
  t.ok('6c. 有 maybePersistContinue 定义', /function maybePersistContinue\s*\(/.test(server));
  const hooks = (server.match(/maybePersistContinue\(sessionId, ac, /g) || []).length;
  t.ok('6d. 四个轮次收尾都挂了钩子（≥4 处调用）', hooks >= 4, 'n=' + hooks);
  t.ok('6e. 内部提示带 _sysNote + context（不冒充主人、可落盘）', /_sysNote:\s*true/.test(server.match(/function maybePersistContinue[\s\S]*?\n\}/)?.[0] || ''));
  t.ok('6f. 主人发话处 resetChain', /persistResetChain\(sessionId\)/.test(server));
  t.ok('6g. 删会话会清 persist 开关', /forgetPersistSession\(id\)/.test(server));
  t.ok('6h. 钩子只在正常收尾（先判 aborted）', /ac\.signal\?\.aborted\)\s*return false/.test(server));
}

console.log('\n── ⑦ 源码层：前端按钮 ──');
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const atBtn = html.indexOf('<button id="persistBtn"');
  const atDir = html.indexOf('<button id="openDir"');
  t.ok('7a. 有【持续模式】按钮', atBtn >= 0 && html.slice(atBtn, atBtn + 200).includes('持续模式'));
  t.ok('7b. 就在【打开工作目录】左侧', atBtn >= 0 && atDir > atBtn, '持续模式 ' + atBtn + ' / 打开工作目录 ' + atDir);
  t.ok('7c. 按钮没设 hidden（手机版也看得到）', !/<button id="persistBtn"[^>]*\bhidden\b/.test(html));
  t.ok('7d. 有 .on 高亮样式', /header button#persistBtn\.on\s*\{/.test(html));
  t.ok('7e. 点击调 POST /api/persist', html.includes("fetch('/api/persist'") && html.includes("method: 'POST'"));
  t.ok('7f. 拉状态调 GET /api/persist', html.includes("fetch('/api/persist?sessionId='"));
  t.ok('7g. 切会话会刷新按钮态（loadTopCfg 里调 refreshPersistBtn）',
    /async function loadTopCfg[\s\S]*?refreshPersistBtn\(/.test(html));
}

t.done();
