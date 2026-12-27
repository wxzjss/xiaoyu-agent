#!/usr/bin/env node
/**
 * check-ctx-live —— 「AI 能实时看到真实上下文」+「停止/退出不丢最新消息」
 *
 * 主人原话（2026-12-06）：
 *   「要求 ai 能实时看到当前会话的上下文情况以及当前模型的上下文上限
 *    （这一点绝对要是真实的，不要出问题），并允许自主判断是否有问题，
 *    允许自主判断系统提示是否存在问题（比如说系统连续提醒压缩了好几次还提醒压缩）。
 *    一切落盘机制都要求必须实时落盘，我不想看到手动停止，或退出重进后最新的那部分消息
 *    （包括工具调用消息等）没有落盘或没在界面上显示。」
 *
 * 这条门禁守的是**真假**，不是「有没有这个函数」：
 *   ① 窗口是官方标注的，必须说「官方标注」；认不出来的，必须说「认不出来 / 不是真值」。
 *      拿兜底的 128000 冒充官方窗口，就是主人点名不许出的问题。
 *   ② 真实用量和本地估算必须**分得开**：没有网关回执时不许出现「真数」两个字。
 *   ③ 0 不许覆盖已有的真值（不然界面上会「上下文突然空了」）。
 *   ④ 重启后能从会话文件里把真值捡回来（`_usage.context_tokens` 一直在盘上）。
 *   ⑤ 连着压三次都没压下去，实况里必须自己报警（主人点名的那个病）。
 *   ⑥ 压缩账要落盘，不能只活在内存里。
 *   ⑦ 压缩关着（Infinity）时，文案里不许出现「Infinity」这种字样。
 *   ⑧ 落盘：停止时「最后那段正文」不许再被 `_landed` 一刀切丢掉；
 *      退出前要等各轮真的落完盘；草稿必须原子写（rename），不然写一半被杀整份作废。
 *
 * 【隔离】全程在子进程里跑，env 里给死 MINI_AGENT_DATA（MEMORY 第 9a 条：
 * 同进程「设 env 再 import」不算隔离，config.dataDir 是模块加载那一刻定死的）。
 * 子进程里自证 config.dataDir 就是那个临时目录，不对就退非零。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { console.log('  ✓ ' + name); return true; }
  fail += 1;
  console.log('  ✗ ' + name + (extra ? '   ' + extra : ''));
  return false;
}

/* ── 第 1 段：跑真的（子进程 + 独立数据目录） ───────────────────────── */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-ctxlive-'));
const probe = `
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
const root = ${JSON.stringify(ROOT)};
const asUrl = (p) => pathToFileURL(p).href;
const { config } = await import(asUrl(path.join(root, 'src/config.mjs')));
const M = await import(asUrl(path.join(root, 'src/ctx-live.mjs')));
const out = { dataDir: config.dataDir, cases: {} };
const S = 'sid-probe';

// 1) 官方标注的窗口
out.cases.knownWindow = M.ctxLiveText(S, { model: 'deepseek-v4.1-flash' });
// 2) 认不出来的模型
out.cases.unknownWindow = M.ctxLiveText(S, { model: 'totally-made-up-model-zzz' });

// 3) 没有真实用量时的措辞
out.cases.noUsage = M.ctxLiveText(S, { model: 'deepseek-v4.1-flash' });
/* 3b) 只有本地估算、没有回执 —— 必须标成「估的」，绝不许说成真数 */
out.cases.estimated = M.ctxLiveText(S, { model: 'deepseek-v4.1-flash', estimate: 120000 });

// 4) 有真实用量
M.noteUsage(S, { tokens: 412336, model: 'deepseek-v4.1-flash', at: Date.now() });
out.cases.withUsage = M.ctxLiveText(S, { model: 'deepseek-v4.1-flash' });
out.cases.realAfterNote = M.realUsageOf(S);

// 5) 0 不许覆盖真值
M.noteUsage(S, { tokens: 0 });
out.cases.realAfterZero = M.realUsageOf(S);

// 6) 压缩关着（Infinity）
out.cases.off = M.ctxLiveText(S, { model: 'deepseek-v4.1-flash', limit: Infinity });

// 7) 连着三次压完不降 → 要自己报警
const S2 = 'sid-probe-2';
M.noteCompress(S2, { before: 900000, after: 880000, limit: 700000 });
M.noteCompress(S2, { before: 890000, after: 870000, limit: 700000 });
M.noteCompress(S2, { before: 880000, after: 860000, limit: 700000 });
out.cases.stuck = M.ctxLiveText(S2, { model: 'deepseek-v4.1-flash' });

// 8) 压完真降了 → 不许报警
const S3 = 'sid-probe-3';
M.noteCompress(S3, { before: 900000, after: 300000, limit: 700000 });
M.noteCompress(S3, { before: 910000, after: 310000, limit: 700000 });
M.noteCompress(S3, { before: 905000, after: 305000, limit: 700000 });
out.cases.healthy = M.ctxLiveText(S3, { model: 'deepseek-v4.1-flash' });

// 9) 压缩账落盘 + 从盘上读回来
out.cases.logLenMemory = M.compressLogOf(S2).length;
M._resetForTest();
out.cases.logLenFromDisk = M.compressLogOf(S2).length;

/* 9b) 【核心回归】压完之后真值必须失效 —— 不然量线会立刻再喊一遍最高档。
 *     这就是主人点名的「连续提醒压缩了好几次还提醒压缩」。 */
const S4 = 'sid-probe-4';
M.noteUsage(S4, { tokens: 920000, model: 'deepseek-v4.1-flash' });
out.cases.freshBeforeCompress = M.freshUsageOf(S4);
M.noteCompress(S4, { before: 920000, after: 300000, limit: 700000, estBefore: 900000, estAfter: 290000 });
out.cases.freshAfterCompress = M.freshUsageOf(S4);
out.cases.realAfterCompress = M.realUsageOf(S4);
out.cases.textAfterCompress = M.ctxLiveText(S4, { model: 'deepseek-v4.1-flash', estimate: 290000 });
/* 新回执回来 → 失效标记必须自动撤销，不能永久退化成估算 */
M.noteUsage(S4, { tokens: 310000, model: 'deepseek-v4.1-flash' });
out.cases.freshAfterNewReceipt = M.freshUsageOf(S4);

// 10) 重启后从会话文件捡回真值
const sessDir = path.join(config.dataDir, '.state', 'sessions');
fs.mkdirSync(sessDir, { recursive: true });
fs.writeFileSync(path.join(sessDir, 'sid-fromdisk.json'), JSON.stringify({
  v: 1, id: 'sid-fromdisk', title: 't', createdAt: 1, updatedAt: 2,
  messages: [
    { role: 'user', content: 'hi', _usage: { context_tokens: 0 } },
    { role: 'user', content: 'yo', _usage: { context_tokens: 98765, model: 'deepseek-v4.1-flash' } },
  ],
}), 'utf8');
out.cases.fromDisk = M.realUsageOf('sid-fromdisk');

console.log(JSON.stringify(out));
`;
const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
  cwd: ROOT,
  env: { ...process.env, MINI_AGENT_DATA: tmp },
  encoding: 'utf8',
});

console.log('[1] 隔离自证');
if (run.status !== 0) {
  console.log('  ✗ 子进程没跑起来');
  console.log(String(run.stderr || '').slice(0, 1200));
  process.exit(1);
}
let R = null;
try { R = JSON.parse(String(run.stdout || '').trim().split('\n').pop()); } catch {}
ok('子进程能跑通并吐回 JSON', !!R);
if (!R) { console.log(String(run.stdout || '').slice(0, 800)); process.exit(1); }
/* 自证：真跑的是临时目录，不是主人的真数据 —— 不对就退非零（MEMORY 第 9 条） */
ok('config.dataDir 就是临时目录（隔离成立）',
  path.resolve(R.dataDir) === path.resolve(tmp),
  '实际 ' + R.dataDir);

const C = R.cases || {};

console.log('[2] 窗口上限：真的说真的，猜的说猜的');
ok('认得出的模型说「官方标注」', /官方标注/.test(String(C.knownWindow || '')));
ok('认不出的模型说「认不出来」', /认不出来/.test(String(C.unknownWindow || '')));
/* 关键断言：兜底窗口绝不许冒充真窗口 —— 必须明写「不是真值」 */
ok('认不出的窗口明写「不是真值」', /不是真值/.test(String(C.unknownWindow || '')));
ok('认不出的窗口里不出现「官方标注」', !/官方标注/.test(String(C.unknownWindow || '')));

console.log('[3] 真实用量 vs 本地估算：两个数不许混');
ok('没有回执时明写「还不知道」', /还不知道/.test(String(C.noUsage || '')));
ok('没有回执时不出现「真数」', !/真数/.test(String(C.noUsage || '')));
ok('拿到回执后标成「真数」', /真数/.test(String(C.withUsage || '')));
ok('拿到回执后带上千分位数字', /412,336/.test(String(C.withUsage || '')));
ok('拿到回执后不再说「还不知道」', !/还不知道/.test(String(C.withUsage || '')));
/* 只有本地估算那一档：这是最容易「拿估算冒充真实」的地方，单独盯死 */
ok('只有估算时标成「本地估算」', /本地估算/.test(String(C.estimated || '')));
ok('只有估算时不许被标成真值', !/\*\*真数\*\*/.test(String(C.estimated || '')));
ok('只有估算时明写「不是真数」', /不是真数/.test(String(C.estimated || '')));

console.log('[4] 真值不许被 0 覆盖');
ok('noteUsage(0) 之后真值还在', Number(C.realAfterZero && C.realAfterZero.tokens) === 412336,
  '实际 ' + JSON.stringify(C.realAfterZero));

console.log('[5] 压缩水位');
ok('关着压缩时不出现 Infinity', !/Infinity/.test(String(C.off || '')));
ok('关着压缩时明说「关着」', /关着/.test(String(C.off || '')));

console.log('[6] 「连续压了好几次还在压」要自己报警');
ok('三次都压不降 → 实况里有 ⚠', /⚠/.test(String(C.stuck || '')));
ok('压完真降了 → 不许报警', !/⚠/.test(String(C.healthy || '')));
ok('压过几次要写出来', /压过 3 次/.test(String(C.stuck || '')));

console.log('[7] 压缩账与真值都要能从盘上捡回来');
ok('内存里记到 3 条', Number(C.logLenMemory) === 3, '实际 ' + C.logLenMemory);
ok('清掉内存后仍能从盘上读到 3 条', Number(C.logLenFromDisk) === 3, '实际 ' + C.logLenFromDisk);
ok('重启后从会话文件里捡回 context_tokens', Number(C.fromDisk && C.fromDisk.tokens) === 98765,
  '实际 ' + JSON.stringify(C.fromDisk));

/* 【核心回归·2026-12-07】压完不许立刻再喊最高档 */
console.log('[7b] 压缩完之后真值必须失效（否则「连续提醒压缩好几次」会复发）');
ok('压之前：真值有效', Number(C.freshBeforeCompress && C.freshBeforeCompress.tokens) === 920000,
  '实际 ' + JSON.stringify(C.freshBeforeCompress));
ok('压之后：真值失效（freshUsageOf 返回 null）', C.freshAfterCompress === null,
  '实际 ' + JSON.stringify(C.freshAfterCompress));
ok('压之后：realUsageOf 仍能报出「上次请求多大」（只是不代表现在）',
  Number(C.realAfterCompress && C.realAfterCompress.tokens) === 920000);
ok('压之后实况块不许说「已经超了」', !/已经超了/.test(String(C.textAfterCompress || '')));
ok('压之后实况块明说「历史被压过，那个数不再代表现在」',
  /不再代表现在/.test(String(C.textAfterCompress || '')));
/* 压缩史那一行也必须是成对值：注入「用 before/after 显示」会显示成 920,000→300,000
 * （真数减估算），而降幅百分比算出来是 67% 却配着不对应的两个数——自相矛盾。 */
ok('压缩史用成对值显示（不是真数除估算）',
  /900,000→290,000/.test(String(C.textAfterCompress || ''))
  && !/920,000→/.test(String(C.textAfterCompress || '')));
ok('新回执回来之后真值重新生效（不许永久退化成估算）',
  Number(C.freshAfterNewReceipt && C.freshAfterNewReceipt.tokens) === 310000,
  '实际 ' + JSON.stringify(C.freshAfterNewReceipt));

/* ── 第 2 段：源码静态判据（接线有没有接上） ───────────────────────── */
console.log('[8] 接线：实况块真的进了提示、量线真的用真数');
const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const agent = src('src/agent.mjs');

/* 8.1 contextMessage 的返回数组里必须有实况块 —— 不做这一步，模块写得再好她也看不见 */
/* 【2026-12-27 修·1.1.39 持续模式在 _plan 与 _now 之间插了 _persist 块，老正则假红】 */
ok('contextMessage 把 _ctxLive 拼进返回',
  /_memT,\s*_plan,\s*(?:_persist,\s*)?_now,\s*_ctxLive\]/.test(agent));
/* 8.2 量线必须优先用真数，不能回去只认估算；
 *     而且必须是 **fresh** 那个 —— 用 realUsageOf 会在压缩完之后拿旧真值
 *      再喊一嗓子最高档（「连续提醒压缩好几次」正是这个）。 */
ok('量线优先用真数（且必须是 freshUsageOf）', /freshUsageOf\(sessionId\)/.test(agent));
ok('量线不再直接读 realUsageOf 当判断依据',
  !/const _real = realUsageOf\(sessionId\);/.test(agent));
ok('量线保留估算兜底（没回执时不能变成 NaN）',
  /_realNow > 0 \? _realNow : estimateTokens\(messages, sessionId\)/.test(agent));
/* 8.3 拿到 usage 要记账；压缩成功也要记账 —— 两处都要，缺一处实况就是残的 */
ok('拿到 usage 时记真数', /noteUsage\(sessionId,\s*\{ tokens:/.test(agent));
ok('压缩成功时记一笔账', /noteCompress\(sessionId/.test(agent));
/* 8.4 实况块必须先取真再算水位，不许自己拍一个数 */
ok('实况块用 effectiveContextLimit 取真水位',
  /limit: effectiveContextLimit\(_m\)/.test(agent));
/* 8.5 闸门与压缩参数必须跟量线同一个口径，不然「喊该压、压不动」会回来。
 * 【断言要指着那一行本身】第一版只查「agent 里出现过 realTokens: _freshTokensForGate()」，
 * 而注入把闸门那一行换成 `{}` 之后，另外两处 compressHistory 的调用还带着同样的串 →
 * 照样绿（守空气）。所以这里钉的是**闸门那一条赋值语句**的完整形状。 */
ok('压缩闸门的赋值语句本身带 realTokens',
  /const _gateOpts = \{ realTokens: _freshTokensForGate\(\) \};/.test(agent));
ok('compressHistory 两个调用点都传了 realTokens（带逗号的两条）',
  (agent.match(/realTokens: _freshTokensForGate\(\),/g) || []).length >= 2);
const ctxlive = fs.readFileSync(path.join(ROOT, 'src/ctx-live.mjs'), 'utf8');
const compressSrc = fs.readFileSync(path.join(ROOT, 'src/compress.mjs'), 'utf8');
ok('历史被压过之后真值会被标过期（markUsageStale）', /markUsageStale/.test(ctxlive));
/* 同样要指着那一行：注入把 `estBefore: _estimatedBefore, estAfter,` 整段换掉，
 * 只查「文件里有没有 estBefore 这个词」会被别处的读回逻辑喂绿。 */
ok('压缩成的返回值里真的带上成对估算值',
  /estBefore: _estimatedBefore, estAfter,/.test(compressSrc));
ok('「压了没降」的判断用成对值，不用可能混口径的 before/after',
  /x\.estAfter\) > 0 \? Number\(x\.estAfter\)/.test(ctxlive));

console.log('[9] 落盘：停止 / 退出不许丢最新那段');
const server = src('src/server.mjs');
/* 9.1 停止路径不许再拿「这一轮落过 assistant 没有」一刀切 */
ok('停止时的正文判据看「这段落没落过」，不再只看 _landed',
  /_alreadyIn/.test(server) && /\(_body && !_alreadyIn\) \|\| \(!_body && !_landed\)/.test(server));
ok('停止时补的那条带轮次号（不然重画会叠成两条）',
  /_msg\._turn = live\.turnId/.test(server));
/* 9.2 退出前要等各轮真落完盘，不能 abort 完立刻返回 */
ok('退出接口等 runningTurns 落完再返回',
  /\/api\/app\/quitting[\s\S]{0,20000}_deadline = Date\.now\(\) \+ 3000/.test(server));
/* 只断言「有 deadline」不够 —— 立刻 resolve 也留得下那行。真正的语义是
 * 「只有当一条都没了、或者等到超时才放行」，这两半必须同时在。 */
ok('放行条件是「都落完了」或「等到超时」，不是立刻返回',
  /if \(!left \|\| Date\.now\(\) > _deadline\) return resolve\(\);/.test(server));
ok('等待用 runningTurns.has 判断（认 finally 删条目）',
  /runningTurns\.has\(String\(id\)\)/.test(server));

console.log('[10] 草稿必须原子写');
const draft = fs.readFileSync(path.join(ROOT, 'src/turn-draft.mjs'), 'utf8');
ok('草稿先写 .tmp 再 rename', /writeFileSync\(tmp,[\s\S]{0,120}renameSync\(tmp, target\)/.test(draft));
ok('不再直接整份覆盖目标文件', !/writeFileSync\(draftPath\(sessionId\)/.test(draft));

console.log('[11] 工具组：还在跑的那组也要落盘');
/* 11.1 不许再出现「这组没齐就整组不接」—— 那是「工具卡在停止/重进后消失」的根因 */
const toolsFn = (() => {
  const i = server.indexOf('const commitToolsNow = () => {');
  if (i < 0) return '';
  return server.slice(i, i + 4000);
})();
ok('commitToolsNow 找得到（不然这条在守空气）', toolsFn.length > 500);
/* 11.1 语义判据：`doneIds` 在 commitToolsNow 里的**唯一**用途就是「这组没齐就整组跳过」。
 * 所以「它不在」等价于「那道闸不在」。不挂注释文案（MEMORY 第 10/11 条）——
 * 第一版写成匹配 `// 这一组必须每个 id 都有结果 … if (!all) continue;`，
 * 注入进一个写法不同的同类闸就照样绿。
 * 11.1b 反过来也要验：不齐也照接，不能变成「只接齐的」换个写法混过去。 */
ok('不再有「这组没齐就整组跳过」的闸（doneIds 已从 commitToolsNow 移除）',
  !/doneIds/.test(toolsFn));
/* 11.2 但悬空 tool_calls 不会 400 这件事必须真有兜底 —— 靠 llm.mjs 的 closeOpen 补假结果。
 * 只删上面那道闸、兜底又不在了，就是「历史里留半截，上游 502」。 */
const llm = fs.readFileSync(path.join(ROOT, 'src/llm.mjs'), 'utf8');
ok('llm.mjs 会给没回传的 tool_call 补一条占位结果（悬空不会 400）',
  /const closeOpen = \(\) => \{[\s\S]{0,300}role: 'tool', tool_call_id: id/.test(llm));

/* ── 收尾 ───────────────────────────────────────────────────────── */
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log('');
if (fail) {
  console.log('FAILED：' + fail + ' 条不成立');
  process.exit(1);
}
console.log('ALL PASS');
