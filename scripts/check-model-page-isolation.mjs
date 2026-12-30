/**
 * check-model-page-isolation.mjs —— 模型页切换不许再污染已有会话（2026-12-30 主人钦定）
 *
 * 主人原话口径：「模型页的切换模型只是决定新建一个会话用的什么模型，已有的会话里
 * 用什么模型由左上角的模型列表决定。」
 *
 * 老病的根：新建会话出生时只记思考档位、没记模型；会话没在左上角选过模型时
 * 解析一律回落全局 activeId。于是模型页一切换，所有「没选过」的老会话跟着变。
 *
 * 本门禁钉（隔离临时目录真跑，不碰真数据）：
 *   ① 存量懒冻结：只有 level 没 modelId 的老会话，第一次被解析时补钉当刻默认；
 *   ② 全局切换够不着：selectModel（模型页切换的等价动作）切走之后，老会话
 *      解析出的模型与 configId 都不变，盘上覆盖不被动；
 *   ③ 第二次冻结独立：全局已切到 B 时第一次解析的老会话钉 B，之后全局切回 A 不动它；
 *   ④ 接线：makeSession 出生冻结、两处分支拷 modelId、启动存量迁移、llm 懒冻结都在册；
 *      左上角打勾只认会话自己钉的（不认全局 active）。
 *
 * 注入验证（脚本外手工做，不写进本文件）：
 *   把 llm.mjs 里懒冻结那块（setOverride(sessionId, { modelId: _act.id })）删掉
 *   → ①②③ 全红 → 改回 → 全绿。改一处、一次一个。
 */
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  OK  ' + n); } else { fail++; console.log('  FAIL ' + n + (d ? '  ← ' + d : '')); } };

const tmp = mkdtempSync(join(tmpdir(), 'modelpage-iso-'));
process.env.MINI_AGENT_DATA = tmp;

const read = (p) => readFileSync(join(import.meta.dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');

try {
  /* ── 造两条聊天模型 ── */
  console.log('\n[造模型]');
  const models = await import('../src/models.mjs');
  const mk = (name, modelName) => models.saveModel({
    name, model: modelName,
    baseURL: 'https://example.invalid/v1_' + name,
    apiKey: 'sk-gate-' + name,
    kind: 'chat',
  });
  const A = mk('gateA', 'gate-model-a');
  const B = mk('gateB', 'gate-model-b');
  models.selectModel(A.id);
  const act0 = models.activeEndpoint();
  ok(act0.id === A.id && act0.source === 'user', '起点：全局默认 = A 且是用户条目（不是 .env 伪装）', JSON.stringify(act0).slice(0, 160));

  const { getOverride, setOverride } = await import('../src/session-overrides.mjs');
  const llm = await import('../src/llm.mjs');

  /* ── ①③ 存量懒冻结 ── */
  console.log('\n[①存量懒冻结]');
  const OLD = 'gateold000000000001';
  setOverride(OLD, { level: 'low' });
  ok(!getOverride(OLD).modelId, '造好老会话：只有思考档位、没钉模型（改口径前的存量形态）');
  ok(llm.modelNameForSession(OLD) === 'gate-model-a', '老会话第一次解析用的是当刻默认 A');
  ok(getOverride(OLD).modelId === A.id, '第一次解析当场把 A 钉进了老会话覆盖');
  ok(getOverride(OLD).level === 'low', '补钉只加模型、没把原思考档位洗掉');

  /* ── ② 全局切换够不着 ── */
  console.log('\n[②全局切换够不着]');
  models.selectModel(B.id);
  ok(models.activeEndpoint().id === B.id, '模型页等价动作：全局默认切到 B 了');
  ok(llm.modelNameForSession(OLD) === 'gate-model-a', '切走之后老会话解析出的还是 A —— 没被污染',
    '拿到 ' + llm.modelNameForSession(OLD));
  ok(llm.configIdForSession(OLD) === A.id, '老会话的 configId 还是 A（计费/窗口口径不跟着变）');
  ok(getOverride(OLD).modelId === A.id, '盘上覆盖还是 A，没被 selectModel 动过');

  /* ── ③ 第二个老会话在 B 时段冻结 ── */
  console.log('\n[③第二次冻结独立]');
  const OLD2 = 'gateold000000000002';
  setOverride(OLD2, { level: 'low' });
  ok(llm.modelNameForSession(OLD2) === 'gate-model-b', '第二个老会话第一次解析钉的是当刻默认 B');
  models.selectModel(A.id);
  ok(llm.modelNameForSession(OLD2) === 'gate-model-b', '全局切回 A 后第二个老会话仍是 B（钉住即冻结）');

  /* ── ④ 接线 ── */
  console.log('\n[④接线]');
  const srv = read('src/server.mjs');
  const from = srv.indexOf('function makeSession(');
  const seg = from > 0 ? srv.slice(from, from + 6000) : '';
  ok(/_ov0\.modelId = _act\.id/.test(seg) && /setOverride\(id, _ov0\)/.test(seg),
    'makeSession 出生即把当刻默认钉进新会话覆盖');
  ok(/_act\.source === 'user'/.test(seg), '出生冻结只在真有用户模型时钉（只有 .env 时不硬塞）');
  const branchHits = (srv.match(/_patch\.modelId = _ov\.modelId/g) || []).length;
  ok(branchHits >= 2, '两处分支（普通 + 存档）都把原会话 modelId 拷过去（命中 ' + branchHits + ' 处）');
  ok(/启动迁移：给/.test(srv) && /listSessions\(\)/.test(srv),
    '启动时存量迁移在册（给没钉过模型的老会话补钉当刻默认）');
  const llmSrc = read('src/llm.mjs');
  ok(/setOverride\(sessionId, \{ modelId: _act\.id \}\)/.test(llmSrc), 'llm 第一次解析时懒冻结在册');
  ok(/_act\.source === 'user'/.test(llmSrc), '懒冻结只钉用户模型条目，不把 .env 伪 id 钉进盘');
  const html = read('public/index.html');
  ok(/cfgState\.isModelCustom \? cfgState\.modelId === m\.id : false/.test(html),
    '左上角打勾只认会话自己钉的模型，不再认全局 active');
  ok(!/m\.id === mdlState\.activeId \? '正在用这一条'/.test(html),
    '模型页行标题不再写「正在用这一条」（改口径为新建默认）');

  ok(getOverride(OLD).modelId === A.id && getOverride(OLD2).modelId === B.id, '收尾：两次冻结的覆盖都落盘存活');
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
  const cleared = !existsSync(tmp);
  console.log(cleared ? '  OK  隔离目录已清除并复核不存在' : '  FAIL 隔离目录没清干净：' + tmp);
  if (!cleared) fail++;
}

console.log('\n────────────');
console.log((fail === 0 ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);
