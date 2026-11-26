/**
 * 【MCP 客户端门禁】
 *
 * 验什么：
 *   · 配置解析（缺失 / 非法 / enabled:false / 正常）
 *   · 命令白名单与环境变量白名单（这是"执行用户机器上的任意命令"的边界）
 *   · 真握手：起一个 fixture server → tools/list → tools/call（含 isError / 未知工具）
 *   · 注册进小鱼工具表后的**全链路**：schema 可见、isToolEnabled 放行、
 *     toolSchemasForRequest 给的是完整参数（不是存根）、runTool 能真调通
 *   · 崩溃/退出后的降级文案、dispose 清理
 *
 * 为什么用 fixture 而不是真 MCP server：门禁必须离线可跑、结果确定。
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FIXTURE = join(ROOT, 'scripts', 'fixtures', 'mcp-fake-server.mjs');

const mcp = await import('../src/mcp.mjs');
const toolsMod = await import('../src/tools.mjs');
const features = await import('../src/features.mjs');

let pass = 0;
let fail = 0;
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('[ok] ' + label); }
  else { fail++; console.log('[FAIL] ' + label + (extra ? '  →  ' + extra : '')); }
};

const tmp = mkdtempSync(join(tmpdir(), 'xy-mcp-check-'));
const cfgFile = join(tmp, 'mcp.json');
const writeCfg = (obj) => writeFileSync(cfgFile, JSON.stringify(obj), 'utf8');
/* fixture 用当前 node 的绝对路径（CI 里 PATH 不一定有 node）；
 * 绝对路径按设计必须显式 allowAnyCommand —— 这条规则本身在下面单独断言。 */
const fixtureServer = (extra) => Object.assign(
  { id: 'fake', command: process.execPath, args: [FIXTURE], allowAnyCommand: true },
  extra || {},
);

try {
  /* ── 1. 配置解析 ───────────────────────────────────────────── */
  const missing = mcp.readMcpConfig(join(tmp, 'nope.json'));
  ok(missing.enabled === false && missing.servers.length === 0, '配置不存在 → 关闭且零 server');

  writeFileSync(cfgFile, '{ this is not json', 'utf8');
  const bad = mcp.readMcpConfig(cfgFile);
  ok(bad.enabled === false && String(bad.error || '').length > 0, '配置非法 JSON → 关闭且报 error');

  writeCfg({ enabled: false, servers: [fixtureServer()] });
  ok(mcp.readMcpConfig(cfgFile).enabled === false, 'enabled 不是 true → 一律不启动');

  writeCfg({ enabled: true, servers: [fixtureServer(), { id: '', command: 'node' }, { id: 'x' }] });
  const parsed = mcp.readMcpConfig(cfgFile);
  ok(parsed.enabled === true && parsed.servers.length === 1 && parsed.servers[0].id === 'fake', '缺 id / 缺 command 的 server 被跳过');

  /* ── 2. 安全边界 ───────────────────────────────────────────── */
  ok(mcp.isAllowedCommand({ command: 'node' }) === true, '白名单：node 放行');
  ok(mcp.isAllowedCommand({ command: 'C:\\Program Files\\nodejs\\node.exe' }) === false, '绝对路径默认不放行');
  ok(mcp.isAllowedCommand({ command: 'C:\\Program Files\\nodejs\\node.exe', allowAnyCommand: true }) === true, 'allowAnyCommand + 绝对路径 → 放行');
  ok(mcp.isAllowedCommand({ command: 'powershell.exe' }) === false, 'powershell 不在白名单 → 拒绝');

  const env = mcp.buildChildEnv({ EXTRA: '1' });
  ok(env.EXTRA === '1' && !('API_KEY' in env) && ('PATH' in env || 'Path' in env), '子进程环境只透传白名单 + 显式 env');

  /* ── 3. 真握手 + 工具清单 ──────────────────────────────────── */
  writeCfg({ enabled: true, servers: [fixtureServer()] });
  const loaded = await mcp.loadMcpTools({ file: cfgFile });
  ok(loaded.servers.length === 1 && loaded.servers[0].ok === true, 'fixture server 连上', JSON.stringify(loaded.servers));
  ok(loaded.tools.length === 3, 'tools/list 拉到 3 个工具', String(loaded.tools.length));
  ok(loaded.tools.every((t) => t.name.startsWith('mcp__fake__')), '工具名带 mcp__<server>__ 前缀', loaded.tools.map((t) => t.name).join(','));
  ok(loaded.tools.every((t) => String(t.description).includes('[MCP:fake]')), '描述带 [MCP:server] 标记');
  ok(loaded.tools.every((t) => t.parameters && t.parameters.type === 'object'), 'inputSchema 原样变成 parameters');

  /* ── 4. 注册进工具表后的全链路 ─────────────────────────────── */
  const added = toolsMod.registerExternalTools(loaded.tools);
  features.registerAlwaysOnToolNames(added);
  const deferral = await import('../src/tool-deferral.mjs');
  deferral.registerCoreToolNames(added);

  const echoName = loaded.tools.find((t) => t._mcp && t._mcp.tool === 'echo').name;
  ok(added.length === 3 && toolsMod.tools.some((t) => t.name === echoName), 'registerExternalTools 进 tools 数组');
  ok(toolsMod.toolSchemas.some((s) => s.function && s.function.name === echoName), '同时进 toolSchemas（模型看得见）');
  ok(features.enabledToolNames('').includes(echoName), 'enabledToolNames 收录（否则模型拿不到）');
  ok(features.isToolEnabled(echoName, '') === true, 'isToolEnabled 放行（否则 runTool 直接判"关着"）');

  const forReq = toolsMod.toolSchemasForRequest('');
  const inReq = forReq.find((s) => s.function && s.function.name === echoName);
  ok(Boolean(inReq), 'toolSchemasForRequest 里有它');
  ok(Boolean(inReq) && JSON.stringify(inReq).includes('要回显的文字'), '给的是完整参数（没被存根化）');

  const r1 = await toolsMod.runTool(echoName, JSON.stringify({ text: 'hi' }), '');
  ok(Boolean(r1) && String(r1.output || '').includes('echo:hi'), 'runTool 全链路真调通', String(r1 && r1.output).slice(0, 120));

  const addName = loaded.tools.find((t) => t._mcp && t._mcp.tool === 'add').name;
  const r2 = await toolsMod.runTool(addName, JSON.stringify({ a: 2, b: 40 }), '');
  ok(String(r2 && r2.output || '').includes('sum=42'), '参数透传正确（add 2+40=42）');

  const boomName = loaded.tools.find((t) => t._mcp && t._mcp.tool === 'boom').name;
  const r3 = await toolsMod.runTool(boomName, '{}', '');
  ok(r3 && r3.ok === false && String(r3.output).includes('kaboom'), 'isError → ok:false 且保留原文');

  const r4 = await toolsMod.runTool(echoName, JSON.stringify({ text: 'x' }), '');
  ok(r4 && r4.ok !== false, '正常调用不会误判成失败');

  /* ── 5. 降级路径 ───────────────────────────────────────────── */
  mcp.disposeMcp();
  ok(mcp.liveServerIds().length === 0, 'dispose 之后没有活着的 server');
  const r5 = await toolsMod.runTool(echoName, JSON.stringify({ text: 'after' }), '');
  ok(r5 && r5.ok === false && String(r5.output).includes('不可用'), 'server 没了 → 明确说不可用（不抛）');

  /* 起不来（--die）：loadMcpTools 不能抛，servers[0].ok=false */
  writeCfg({ enabled: true, servers: [fixtureServer({ args: [FIXTURE, '--die'], timeoutMs: 5000 })] });
  const dead = await mcp.loadMcpTools({ file: cfgFile });
  ok(dead.servers.length === 1 && dead.servers[0].ok === false && dead.tools.length === 0, 'server 起不来 → ok:false 且零工具、不抛', JSON.stringify(dead.servers[0] && dead.servers[0].error).slice(0, 120));

  /* 握手返回非对象：必须失败而不是带着坏状态继续 */
  writeCfg({ enabled: true, servers: [fixtureServer({ id: 'bad', args: [FIXTURE, '--bad-init'], timeoutMs: 5000 })] });
  const badInit = await mcp.loadMcpTools({ file: cfgFile });
  ok(badInit.servers[0].ok === false, 'initialize 返回非对象 → 判失败', JSON.stringify(badInit.servers[0] && badInit.servers[0].error).slice(0, 120));

  /* ── 6. 小工具函数 ─────────────────────────────────────────── */
  ok(mcp.sanitizeName('a b/c.d') === 'a_b_c_d', 'sanitizeName 清洗非法字符', mcp.sanitizeName('a b/c.d'));
  ok(mcp.flattenContent([{ type: 'text', text: 'a' }, { type: 'image', mimeType: 'image/png' }]).includes('a'), 'flattenContent 摊平 text 并占位图片');
  ok(mcp.mcpEnabledByEnv() === true, '默认开启（配置缺失时仍是零动作）');
} catch (e) {
  fail++;
  console.log('[FAIL] 未预期异常：' + String((e && e.stack) || e));
} finally {
  try { mcp.disposeMcp(); } catch { /* 清理失败不影响结论 */ }
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* 临时目录清不掉就留着 */ }
}

console.log('———— MCP 客户端：' + pass + '/' + (pass + fail) + ' 通过 ————');
if (fail) { console.log('失败 ' + fail + ' 条'); process.exit(1); }
