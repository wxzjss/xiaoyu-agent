/**
 * check-blender-plugin.mjs — 【1.1.92】守「Blender MCP 程序登记 + 项目页」。
 *
 * 主人令：给小鱼Agent 内置 ahujasid/mcp-for-blender 以及 `uvx mcp-for-blender setup`
 * 一起发布。摆法跟 StudioTwin 同口径（见 docs/工具上架规范.md 第三节）：
 *   · pluginsView() 把 blender 程序登记并进清单（type feature、mcp:true、project:true）；
 *   · 启停读写 .state/mcp.json 里 blender 那一项的 enabled（mcp.mjs 读到 false 跳过），
 *     不另存第二套状态；命令 uvx 在白名单里、裸名字直接放行；
 *   · 开机自动补登记在 loadAndRegisterMcpTools 之前（server.mjs listen 成功后）；
 *   · 项目页三条接口排在 /<id> 通配之前，setup 把完整输出回给前端、不吞。
 *   · 【1.1.109】本机没 uvx 时「跑 setup」先自举下载托管 uv 到 runtime/uv/（校验
 *     sha256），再跑非交互 install-addon；登记命令改成托管 uvx 绝对路径
 *     （allowAnyCommand），不再只认 PATH 里的裸 uvx —— 修 spawn uvx ENOENT。
 *
 * 走隔离 dataDir 真代码（plugins.mjs 只吃 config.dataDir）+ 服务端源码段断言。
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => readFileSync(join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? ' :: ' + String(extra).slice(0, 240) : '')); }
};

/* ── ① 隔离 dataDir 真行为 ── */
const tmp = join(tmpdir(), 'xy-bld-' + randomUUID().slice(0, 8));
mkdirSync(join(tmp, '.state'), { recursive: true });
process.env.MINI_AGENT_DATA = tmp;
const P = await import(pathToFileURL(join(ROOT, 'src/plugins.mjs')).href + '?bld=' + Date.now());

try {
  const view = P.pluginsView();
  const bl = view.find((x) => x.id === 'blender');
  ok(Boolean(bl), 'pluginsView 里有 blender 登记', JSON.stringify(view.map((x) => x.id)));
  ok(bl && bl.mcp === true && bl.type === 'feature' && bl.project === true, '登记带 mcp/project 标记', bl && JSON.stringify(Object.keys(bl)));
  ok(bl && bl.mcpUrl === P.BLENDER_REPO_URL, '登记带项目地址', bl && bl.mcpUrl);
  ok(bl && bl.enabled === false, '没登记进 mcp.json 时显停用（诚实状态）', String(bl && bl.enabled));
  ok(bl && /uvx mcp-for-blender/.test(bl.description || ''), '卡说明写明 uvx 起服务口径');

  ok(P.ensureBlenderRegistered() === true, 'ensure 补登记');
  const mcp = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  const row = (mcp.servers || []).find((s) => s.id === 'blender');
  ok(Boolean(row) && (row.command === 'uvx' || (row.allowAnyCommand === true && /[:/\\]/.test(String(row.command)))) && Array.isArray(row.args) && row.args.includes('mcp-for-blender'), 'mcp.json 里补出 blender 项（裸 uvx 或绝对路径+allowAnyCommand，1.1.109）', JSON.stringify(row));
  ok(P.blenderEnabled() === true, '补登记后启用状态为开');
  P.ensureBlenderRegistered();
  const mcp2 = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  ok((mcp2.servers || []).filter((s) => s.id === 'blender').length === 1, '重复登记不加第二项');

  const off = P.setBlenderEnabled(false);
  ok(off.ok && P.blenderEnabled() === false, '关开关 → blender 停用');
  const mcp3 = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  ok((mcp3.servers.find((s) => s.id === 'blender') || {}).enabled === false, 'mcp.json 里写入 enabled:false');
  const on = P.setBlenderEnabled(true);
  ok(on.ok && P.blenderEnabled() === true, '开开关 → blender 启用');
  ok(P.togglePlugin('blender', false).ok && P.blenderEnabled() === false, '通用开关口 togglePlugin 也认 blender');
  const rm = P.removePlugin('blender');
  ok(!rm.ok && /不能卸载/.test(rm.error || ''), '卸载被拦并明说关开关即可', rm.error);

  const st = P.blenderStatus();
  ok(st.registered === true && st.port === 9876 && st.setupCmd === 'uvx mcp-for-blender setup', 'status 报登记/setup 命令/端口', JSON.stringify(st));
  ok(typeof P.runBlenderSetup === 'function', 'runBlenderSetup 在册（setup 一条口）');
  ok(typeof P.resolveBlenderUvx === 'function' && typeof P.ensureUvManaged === 'function' && typeof P.blenderUvxPath === 'function', '托管 uv 自举三件套在册（1.1.109 修 ENOENT）');
  ok('uvxPath' in st && 'installAddonCmd' in st && st.installAddonCmd === 'uvx mcp-for-blender install-addon', 'status 报 uvx 路径与 install-addon 命令', JSON.stringify(st));
  ok(st.uvxOk === Boolean(st.uvxPath), 'uvxOk 与 uvxPath 自洽（找到/找不到一致）', JSON.stringify(st));
} catch (e) {
  fail++;
  console.log('FAIL  plugins 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 500));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}

/* ── ② 服务端源码段：三接口排在通配之前 + 开机自动补登记在接入 MCP 之前 ── */
const server = R('src/server.mjs');
const iStatus = server.indexOf("'/api/plugins/' + BLENDER_ID + '/status'");
const iWild = server.indexOf("url.pathname.match(/^\\/api\\/plugins\\/");
ok(iStatus >= 0, 'GET /api/plugins/blender/status 在册');
ok(iStatus >= 0 && iWild > iStatus, 'blender status 接口排在 /<id> 通配之前（否则被吞）');
ok(server.includes("'/api/plugins/' + BLENDER_ID + '/ensure'"), 'POST ensure 接口在册');
ok(server.includes("'/api/plugins/' + BLENDER_ID + '/setup'"), 'POST setup 接口在册');
const iBoot = server.indexOf('ensureBlenderRegistered()');
const iMcpBoot = server.indexOf('m.loadAndRegisterMcpTools()');
ok(iBoot >= 0 && iMcpBoot > iBoot, '开机自动补登记在 loadAndRegisterMcpTools 之前');

/* ── ③ 前端：项目页 + 项目钮分发 ── */
const html = R('public/index.html');
ok(html.includes('<dialog id="bldDlg">'), 'Blender 项目页 dialog 在册');
ok(html.includes('openBlenderProject'), '前端有 openBlenderProject');
ok(html.includes("id === 'blender'") && html.includes('openBlenderProject()'), '项目钮分发认 blender');
ok(html.includes('/api/plugins/blender/status') && html.includes('/api/plugins/blender/setup'), '前端调 blender status/setup 接口');
ok(html.includes('bldUvxPath'), '前端项目页有 uvx 路径行（1.1.109）');
ok(html.includes('自动下载托管 uv'), '前端文案写明没装 uv 时自动下载托管 uv（1.1.109）');

console.log('\n' + pass + ' 过 / ' + fail + ' 败');
process.exit(fail ? 1 : 0);
