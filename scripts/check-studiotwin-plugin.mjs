/**
 * check-studiotwin-plugin.mjs — 【1.1.92】守「StudioTwin 插件页登记 + 项目页」。
 *
 * 主人报：插件页里没有检查鱼做的那个插件（StudioTwin MCP）。1.1.92 补法：
 *   · pluginsView() 把 studi otwin 程序登记并进插件清单（type feature、mcp:true）；
 *   · 启停状态读 .state/mcp.json 里那一项的 enabled（mcp.mjs 读到 false 就跳过
 *     该 server），开关写回同一份配置，不另存第二套状态；
 *   · 桥缺失时 ensureStudioTwinBridge 写回内置桥，登记缺失时补进 mcp.json
 *     （只补缺、不覆盖主人已改的）；
 *   · 项目页填 Key 只写密钥文件，状态接口只报在/不在、绝不回显 Key；
 *   · 服务端三条接口排在 /<id> 通配之前（否则 status 会被当插件 id 吞掉）。
 *
 * 走隔离 dataDir 真代码（plugins.mjs 只吃 config.dataDir）+ 服务端源码段断言。
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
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
const tmp = join(tmpdir(), 'xy-stwin-' + randomUUID().slice(0, 8));
mkdirSync(join(tmp, '.state'), { recursive: true });
process.env.MINI_AGENT_DATA = tmp;
/* config.mjs 在 import 时读 dataDir，必须先设好环境变量再 import plugins.mjs */
const P = await import(pathToFileURL(join(ROOT, 'src/plugins.mjs')).href + '?stwin=' + Date.now());

try {
  /* pluginsView 首位就是 StudioTwin 登记 */
  const view = P.pluginsView();
  const st = view.find((x) => x.id === 'studiotwin');
  ok(Boolean(st), 'pluginsView 里有 studi otwin 登记', JSON.stringify(view.map((x) => x.id)));
  ok(st && st.mcp === true && st.type === 'feature' && st.project === true, '登记带 mcp/project 标记', st && JSON.stringify(Object.keys(st)));
  ok(st && st.mcpUrl === 'https://api.studiotwin.ai/mcp', '登记带远程服务地址', st && st.mcpUrl);
  ok(st && st.enabled === false, '没登记进 mcp.json 时显停用（诚实状态）', String(st && st.enabled));

  /* 补登记：桥 + mcp.json 项都补上，只补缺 */
  const ens1 = { bridge: P.ensureStudioTwinBridge(), reg: P.ensureStudioTwinRegistered() };
  ok(ens1.bridge && ens1.reg, 'ensure 补桥 + 补登记', JSON.stringify(ens1));
  ok(existsSync(P.STUDIOTWIN_BRIDGE_FILE), '内置桥真写到了桥路径', P.STUDIOTWIN_BRIDGE_FILE);
  const mcp = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  const row = (mcp.servers || []).find((s) => s.id === 'studiotwin');
  ok(Boolean(row) && row.command === 'node' && Array.isArray(row.args), 'mcp.json 里补出 studi otwin 项', JSON.stringify(row));
  ok(P.studioTwinEnabled() === true, '补登记后启用状态为开');
  /* 再 ensure 一次不重复加项（幂等） */
  P.ensureStudioTwinRegistered();
  const mcp2 = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  ok((mcp2.servers || []).filter((s) => s.id === 'studiotwin').length === 1, '重复登记不加第二项');

  /* 开关联动写 mcp.json（插件页开关 → mcp 的 enabled 字段） */
  const off = P.setStudioTwinEnabled(false);
  ok(off.ok && P.studioTwinEnabled() === false, '关开关 → studi otwin 停用');
  const mcp3 = JSON.parse(readFileSync(join(tmp, '.state', 'mcp.json'), 'utf8'));
  ok((mcp3.servers.find((s) => s.id === 'studiotwin') || {}).enabled === false, 'mcp.json 里写入 enabled:false（mcp.mjs 读到跳过）');
  const on = P.setStudioTwinEnabled(true);
  ok(on.ok && P.studioTwinEnabled() === true, '开开关 → studi otwin 启用');
  ok(P.togglePlugin('studiotwin', false).ok && P.studioTwinEnabled() === false, '通用开关口 togglePlugin 也认 studi otwin');
  /* 卸载被拦（程序登记不是文件夹） */
  const rm = P.removePlugin('studiotwin');
  ok(!rm.ok && /不能卸载/.test(rm.error || ''), '卸载被拦并明说关开关即可', rm.error);

  /* 填 Key：只写文件、状态只报在否，绝不回显 */
  const saved = P.saveStudioTwinKey('st_testkey_12345');
  ok(saved.ok, 'saveStudioTwinKey 成功', saved.error);
  const keyOnDisk = readFileSync(P.STUDIOTWIN_KEY_FILE, 'utf8').trim();
  ok(keyOnDisk === 'st_testkey_12345', 'Key 真写到密钥文件');
  const status = P.studioTwinStatus();
  ok(status.keySet === true, '状态报 Key 已填');
  ok(!JSON.stringify(status).includes('st_testkey'), '状态绝不回显 Key 本身');
  const empty = P.saveStudioTwinKey('   ');
  ok(!empty.ok && readFileSync(P.STUDIOTWIN_KEY_FILE, 'utf8').trim() === 'st_testkey_12345', '空 Key 不覆盖已存的');

  /* 内置桥正文可被 node 检查（语法不炸） */
  const { spawnSync } = await import('node:child_process');
  const chk = spawnSync(process.execPath, ['--check', P.STUDIOTWIN_BRIDGE_FILE], { encoding: 'utf8' });
  ok(chk.status === 0, '内置桥通过 node --check', String(chk.stderr || '').slice(0, 200));
} catch (e) {
  fail++;
  console.log('FAIL  plugins 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 500));
} finally {
  /* 只清隔离临时目录。桥路径是固定真路径（D:\模型\studiotwin\bridge\），
   * 测试若把桥写出来那是补齐了缺口、不是该删的垃圾——绝不许在这里 rm 它
   * （2026-12-28 哨兵首跑把检查鱼的桥删了，教训在此）。 */
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}

/* ── ② 服务端源码段：三接口排在通配之前 + 只写不回显 ── */
const server = R('src/server.mjs');
const iStatus = server.indexOf("'/studiotwin/status'") >= 0 || server.indexOf("STUDIOTWIN_ID + '/status'");
const iStatusReal = server.indexOf("'/api/plugins/' + STUDIOTWIN_ID + '/status'");
const iWild = server.indexOf("url.pathname.match(/^\\/api\\/plugins\\/");
ok(iStatusReal >= 0, 'GET /api/plugins/studiotwin/status 在册');
ok(iStatusReal >= 0 && iWild > iStatusReal, 'status 接口排在 /<id> 通配之前（否则被吞）');
ok(server.includes("'/api/plugins/' + STUDIOTWIN_ID + '/ensure'"), 'POST ensure 接口在册');
ok(server.includes("'/api/plugins/' + STUDIOTWIN_ID + '/key'"), 'POST key 接口在册');
const pluginsSrc = R('src/plugins.mjs');
ok(!/console\.(log|warn|error).*key/i.test(pluginsSrc), 'plugins.mjs 不打日志 Key');
ok(!pluginsSrc.includes('return { ok: true, key'), '保存 Key 不回显 Key');

console.log('\n' + pass + ' 过 / ' + fail + ' 败');
process.exit(fail ? 1 : 0);
