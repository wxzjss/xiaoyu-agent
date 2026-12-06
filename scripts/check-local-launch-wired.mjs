#!/usr/bin/env node
/**
 * check-local-launch-wired.mjs — 【「模型没开就自动拉起」必须真的接在三个入口上】
 *
 * 【2026-12-06 修·主人 11-25 要的功能，代码写好了却没人调】
 *
 * 主人原话：「启动小鱼Agent时或者在模型页点【拉一下】与【测连通】时如果没开就自动开，
 * 我要的是该改动是通用的而不是仅这一个模型有效」。
 *
 * `src/local-launch.mjs` 早就写齐了（探端口 / 按配方 spawn / 等就绪 / 并发去重），
 * 注释还老老实实写着「给 server.mjs 启动时用」—— 可全库 **0 个调用方**。
 * 也就是说主人配好配方，点「测连通」照样连不上，界面上只会说「不通」。
 * 这正是 MEMORY 第 16 条那一类：**有函数但没人调，等于没有**。
 *
 * 本门禁守的是**危害**：
 *   · 三个入口（启动 / 测连通 / 拉一下）缺一个 → 那条路上主人看到的是「连不上」
 *   · 只接了远程也能跑的那种写法 → 本机服务根本没被拉起来（等于没接）
 *   · 配方找不出来（尾斜杠 / 尾部 /v1 写法不同就找不到）→ 配了也没用
 *   · 拉起变成「把远程服务商也 spawn 一遍」→ 那是越权，必须在 isLocalUrl 处挡住
 *
 * 行为断言在**子进程 + 隔离数据目录**里跑，理由见 MEMORY 第 9a 条：
 * `config.dataDir` 在模块加载那一刻就定死了，「先设 env 再 import」不算隔离。
 */
import { makeChecker } from './_harness_util.mjs';
import { makeTempDir, cleanup } from './_tmp.mjs';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const t = makeChecker('模型 / 没开就自动拉起');

/* ══════════════════════════════════════════════════════════════════════════
 * ① 模块本身：管用的那几个函数都在
 * ══════════════════════════════════════════════════════════════════════════ */
const launchSrc = fs.readFileSync('src/local-launch.mjs', 'utf8');
for (const name of ['isLocalUrl', 'probePort', 'hasRecipe', 'ensureLocalUp', 'warmActiveLocal']) {
  t.ok('local-launch 里还有 ' + name,
    new RegExp('export\\s+(?:async\\s+)?function\\s+' + name + '\\b').test(launchSrc));
}

/* ══════════════════════════════════════════════════════════════════════════
 * ② 接线：判 import 语句和**调用点所在的那一段**，不判「文件里出现过这个词」
 *
 * 这一步很要紧：上一次这个病就是「文件里有函数、注释里写着给谁用」，
 * 用 /ensureLocalUp/ 一搜两处都有，看起来接得好好的。
 * ══════════════════════════════════════════════════════════════════════════ */
const srv = fs.readFileSync('src/server.mjs', 'utf8');

const importLine = (s) => (s.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/local-launch\.mjs'/) || [])[1] || '';
const imported = importLine(srv).split(',').map((x) => x.trim());
t.ok('server 从 local-launch 导入 ensureLocalUp', imported.includes('ensureLocalUp'));
t.ok('server 从 local-launch 导入 warmActiveLocal', imported.includes('warmActiveLocal'));
t.ok('server 从 models 导入 launchEntryFor',
  /import\s*\{[^}]*launchEntryFor[^}]*\}\s*from\s*'\.\/models\.mjs'/.test(srv));

/** 抠出某个路由分支的代码段（从 pathname 标记到下一个顶层 if (req. 之前） */
function routeSeg(marker) {
  const at = srv.indexOf(marker);
  if (at < 0) return '';
  const end = srv.indexOf('\n  if (req.method', at + marker.length);
  return srv.slice(at, end > at ? end : at + 6000);
}

const segTest = routeSeg("url.pathname === '/api/models/test'");
const segDiscover = routeSeg("url.pathname === '/api/models/discover'");

t.ok('「测连通」路由里拉起了本地服务（ensureLocalUp）',
  /await\s+ensureLocalUp\s*\(/.test(segTest),
  segTest ? '' : '找不到 /api/models/test 那段代码');
t.ok('「拉一下」路由里也拉起了（ensureLocalUp）',
  /await\s+ensureLocalUp\s*\(/.test(segDiscover),
  segDiscover ? '' : '找不到 /api/models/discover 那段代码');

/* 启动那处：必须落在 listen 回调里 —— 落在模块顶层就成了「import 时就 spawn」，
 * 会让所有引用 server.mjs 的门禁/工具顺手拉起一堆子进程。 */
{
  const at = srv.indexOf('server.listen(');
  const seg = at >= 0 ? srv.slice(at) : '';
  t.ok('启动时拉起当前那条本地模型（在 listen 回调里调 warmActiveLocal）',
    /warmActiveLocal\s*\(/.test(seg),
    at < 0 ? '找不到 server.listen' : '');
  t.ok('启动那处不 await（开机不许被服务启动拖住）',
    !/await\s+warmActiveLocal\s*\(/.test(seg));
}

/* 三个入口都得先「按这条模型把配方找出来」，不能拿整个 models 列表瞎试 */
t.ok('三处都用 launchEntryFor 找配方',
  (srv.match(/launchEntryFor\s*\(/g) || []).length >= 3,
  '实际 ' + (srv.match(/launchEntryFor\s*\(/g) || []).length + ' 处');

/* ══════════════════════════════════════════════════════════════════════════
 * ③ 行为：真跑。子进程 + 隔离数据目录（config.dataDir 加载时就定死）
 * ══════════════════════════════════════════════════════════════════════════ */
/* 【临时目录走 _tmp.mjs】以前是裸 `mkdtempSync` + 行尾 `rmSync`：
 * 中途抛 / 断言挂 / 被 taskkill / Ctrl-C 都跑不到那行，本机会攒下一堆
 * `xy-launch-*`（MEMORY 第 52e 条：判据不是「文件里有 rmSync」，是「有没有兜底」）。 */
const tmpRoot = makeTempDir('xy-launch-');
const probe = `
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/* 【按 cwd 解析项目文件】探针脚本本身写在临时目录里，
 * 相对路径 './src/config.mjs' 会按**脚本所在目录**解析 → ERR_MODULE_NOT_FOUND。
 * 一律走绝对路径 + file:// URL。 */
const R = (p) => pathToFileURL(path.join(process.cwd(), p)).href;

const out = { steps: [] };
const say = (k, v) => out.steps.push([k, v]);

/* 自证隔离：不对就立刻退非零，绝不往真目录里写 */
const { config } = await import(R('src/config.mjs'));
const dataDir = String((config && config.dataDir) || '');
if (!dataDir || !path.resolve(dataDir).toLowerCase().includes(${JSON.stringify(path.basename(tmpRoot).toLowerCase())})) {
  console.log(JSON.stringify({ fatal: 'isolation-failed', dataDir }));
  process.exit(3);
}

/* 先写一份 models.json：一条带配方（本机）、一条不带配方、一条远程但带配方
 * 【注意路径】模型库真身在 <dataDir>/.state/models.json（models.mjs:10），
 * 写到 <dataDir>/models.json 的话 readRaw 一个字都读不到、byId 全空。 */
const modelsFile = path.join(dataDir, '.state', 'models.json');
fs.mkdirSync(path.dirname(modelsFile), { recursive: true });
const rec = {
  models: [
    { id: 'loc1', name: '本地小模型', model: 'm1', baseURL: 'http://127.0.0.1:PORT1/v1', apiKey: 'k',
      launch: { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], readyMs: 20000 } },
    { id: 'plain', name: '没配方', model: 'm2', baseURL: 'http://127.0.0.1:9/v1', apiKey: 'k' },
    { id: 'remote', name: '远程', model: 'm3', baseURL: 'https://api.example.com/v1', apiKey: 'k',
      launch: { command: 'echo', args: ['x'] } },
  ],
  activeId: 'loc1',
};
fs.writeFileSync(modelsFile, JSON.stringify(rec));

const M = await import(R('src/models.mjs'));
const L = await import(R('src/local-launch.mjs'));

/* ① 按 id 找得到配方 */
const byId = M.launchEntryFor({ id: 'loc1' });
say('byId', !!byId && !!(byId.launch && byId.launch.command));

/* ② 按地址找：尾斜杠 / 尾部 /v1 写法不同也得认出来（这是"配了却没生效"最常见的原因） */
say('byBaseSlash', !!M.launchEntryFor({ baseURL: 'http://127.0.0.1:PORT1/v1/' }));
say('byBaseNoV1', !!M.launchEntryFor({ baseURL: 'http://127.0.0.1:PORT1' }));

/* ③ 没配方的那条必须返回 null（不然会拿空命令去 spawn） */
say('noRecipe', M.launchEntryFor({ id: 'plain' }) === null);

/* ④ 远程地址就算有配方，也不许被拉起（越权） */
const rRemote = await L.ensureLocalUp(M.launchEntryFor({ id: 'remote' }), { waitMs: 2000 });
say('remoteSkipped', !!(rRemote && rRemote.skipped));

/* ⑤ 端口已经开着 → alreadyUp，而且不许 spawn */
const upPort = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; res({ s, p }); }); });
const upEntry = { id: 'up', name: '已开着', baseURL: 'http://127.0.0.1:' + upPort.p + '/v1', launch: { command: 'echo' } };
const rUp = await L.ensureLocalUp(upEntry, { waitMs: 3000 });
say('alreadyUp', !!(rUp && rUp.ok && rUp.alreadyUp));
upPort.s.close();

/* ⑥ 端口没开 + 有配方 → 真的 spawn 一个并等到端口通 */
const freePort = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const child = 'require("net").createServer(()=>{}).listen(' + freePort + ',"127.0.0.1")';
const startEntry = { id: 'start', name: '要拉起', baseURL: 'http://127.0.0.1:' + freePort + '/v1',
  launch: { command: process.execPath, args: ['-e', child], readyMs: 15000 } };
const rStart = await L.ensureLocalUp(startEntry, { waitMs: 15000, pollMs: 200 });
say('started', !!(rStart && rStart.ok && rStart.started && rStart.pid));
if (rStart && rStart.pid) { try { process.kill(rStart.pid); } catch {} }

/* ⑦ 配方命令是错的 → 必须如实报错，不许假装 ok
 * 【端口要换一个】刚才那个已经被起起来的子进程占着，探端口会先成功 →
 * 直接返回 alreadyUp，这一条就永远测不到「坏配方」。 */
const deadPort = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const badEntry = { id: 'bad', name: '坏配方', baseURL: 'http://127.0.0.1:' + deadPort + '/v1',
  launch: { command: 'definitely-not-a-real-command-xyz', args: [], readyMs: 3000 } };
const rBad = await L.ensureLocalUp(badEntry, { waitMs: 3000, pollMs: 200 });
say('badReported', !(rBad && rBad.ok === true));

console.log(JSON.stringify(out));
process.exit(0);
`; /* 端口占位符 PORT1 在下面一次性替换成真端口 */

/* 先摇一个空闲端口给 loc1 用（不监听，只是拿个号） */
const tmpPort = await new Promise((res) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});
/* 【必须 replaceAll】String.replace 传字符串只换第一处 —— 第一版就栽在这，
 * 结果 models.json 里是真端口、两条查询里还是字面 PORT1 → 永远找不到。 */
const script = probe.replaceAll('PORT1', String(tmpPort));
const scriptFile = path.join(tmpRoot, '_probe.mjs');
fs.writeFileSync(scriptFile, script);

let ran = { ok: false, raw: '' };
try {
  /* 【必须起子进程】见 MEMORY 第 9a 条：config.dataDir 在模块加载那一刻定死 */
  const r = spawnSync(process.execPath, [scriptFile], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 120000,
    env: { ...process.env, MINI_AGENT_DATA: tmpRoot, TEMP: tmpRoot, TMP: tmpRoot },
  });
  ran = { ok: r.status === 0, raw: String(r.stdout || '') + String(r.stderr || '') };
} finally {
  /* 【收尾】失败也要删 —— makeTempDir 挂了进程退出钩子兜底，这里再主动收一次
   * （不然下面那条「跑完不留垃圾」得等到进程退出才成立，验不了）。
   * 删完还必须 existsSync 复核：本机 rmSync 是"丢回收站"，不抛错也可能没删掉。 */
  cleanup();
}
if (fs.existsSync(tmpRoot)) {
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
}

let parsed = null;
try { parsed = JSON.parse((ran.raw.match(/\{[\s\S]*\}/g) || []).pop() || 'null'); } catch { parsed = null; }

t.ok('隔离子进程跑起来了（真 import 真函数）', ran.ok && !!parsed,
  ran.ok ? '' : '退出非零：' + ran.raw.slice(-400));

const step = (k) => {
  const hit = (parsed && parsed.steps || []).find((s) => s[0] === k);
  return hit ? hit[1] === true : false;
};
if (parsed && parsed.steps) {
  t.ok('按 id 能找出配方', step('byId'));
  t.ok('按地址也能找出配方（尾斜杠写法不同照样认）', step('byBaseSlash'), '这一条错了 = 配了也不生效');
  t.ok('按地址也能找出配方（有没有 /v1 都认）', step('byBaseNoV1'));
  t.ok('没配方的那条返回 null（不拿空命令去 spawn）', step('noRecipe'));
  t.ok('远程地址就算配了配方也不拉起（不越权）', step('remoteSkipped'));
  t.ok('端口已经开着 → 直接说已开着，不重复 spawn', step('alreadyUp'));
  t.ok('端口没开 + 有配方 → 真的起得来并等到端口通', step('started'));
  t.ok('配方本身就是错的 → 如实报错，不假装成功', step('badReported'));
} else {
  t.ok('行为断言没跑成（上面那条红已经说明）', false, String(ran.raw || '').slice(-200));
}

t.ok('临时目录已清理（跑完不留垃圾）', !fs.existsSync(tmpRoot));

t.done();
