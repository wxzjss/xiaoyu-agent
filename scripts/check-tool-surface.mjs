/**
 * check-tool-surface.mjs — 工具上架规范哨兵（2026-12-28 主人令）。
 *
 * 主人原话：「要让小鱼Agent知道自己有某个能力，最好的办法是把工具摆在她面前」
 * 「制作某个带有工具的东西时，会主动让工具摆在小鱼Agent面前」
 * 「规范里要有：工具名要是中文」
 *
 * 钉三件事（规范全文在 docs/工具上架规范.md）：
 *   ① 可见面闭环：MCP 工具必须同时登记进 tools 表、features 永开名单、deferral 常驻集
 *      （少一处 = 注册了她看不见 / 用不上）；
 *   ② 每个已启用工具都能查到中文显示名（featureNameOfTool 非空）——给主人看的必须是中文；
 *   ③ 存根化只许发生在「已有中文名」的工具上（存根描述一句话必须非空）。
 *
 * 纯行为断言：真 import mcp.mjs 的 toToolDefinition 造假工具、真走
 * registerAlwaysOnToolNames + registerCoreToolNames、真调 enabledToolSchemas /
 * featureNameOfTool。隔离 dataDir，不起服务、不 spawn 外部进程。
 */
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? ' :: ' + String(extra).slice(0, 240) : '')); }
};

const tmp = join(tmpdir(), 'xy-toolsurf-' + randomUUID().slice(0, 8));
mkdirSync(join(tmp, '.state'), { recursive: true });
process.env.MINI_AGENT_DATA = tmp;
const U = (p) => pathToFileURL(join(ROOT, p)).href;
/* 【import 顺序】tools.mjs 与 tools-sendfile.mjs 互引（循环），必须先把 tools.mjs
 * 作为入口加载完，再拿 features/deferral。features 内部若先被 deferral 牵进来
 * 会让 tools.mjs 在初始化到一半时被 tools-sendfile 反向引用，抛 TDZ。
 * 隔离靠的是 MINI_AGENT_DATA，模块实例靠 ?ts= 绕缓存——但同一把模块图里
 * 只该 import 一次 tools 强链（tools → sendfile → tools 的边由 Node 处理）。 */
/* 【不能带 ?ts=】tools.mjs ↔ tools-sendfile.mjs 是循环引用：带查询串会让两份
 * 模块图各拿一份，sendFileTool 还没初始化就被 tools.mjs 数组先引用 → TDZ。
 * 不带查询串走正常单图，Node 自己解环。隔离靠 MINI_AGENT_DATA，不靠换实例。 */
const Q = '';
try {
  const T = await import(U('src/tools.mjs') + Q);
  const F = await import(U('src/features.mjs') + Q);
  const D = await import(U('src/tool-deferral.mjs') + Q);
  const MCP = await import(U('src/mcp.mjs') + Q);

  /* ── ① MCP 三处登记闭环（规范第二节） ── */
  const fake = MCP.toToolDefinition('blender', { name: 'execute_blender_code', description: '在正在开的 Blender 里跑一段 Python', inputSchema: { type: 'object', properties: {} } });
  ok(fake.name === 'mcp__blender__execute_blender_code', 'MCP 工具协议名带 server 前缀', fake.name);
  F.registerAlwaysOnToolNames([fake.name]);
  D.registerCoreToolNames([fake.name]);
  ok(F.isAlwaysOnTool(fake.name) === true, 'features 永开名单认得 MCP 工具', fake.name);
  ok(F.isToolEnabled(fake.name, '') === true, 'isToolEnabled 放行 MCP 工具', fake.name);
  ok(D.CORE_TOOLS.has(fake.name), 'deferral 常驻集认得 MCP 工具（不进存根化）', fake.name);
  ok(F.enabledToolNames('').includes(fake.name), 'enabledToolNames 含 MCP 工具（模型手里有）');
  const cnFake = F.featureNameOfTool(fake.name);
  ok(typeof cnFake === 'string' && cnFake.length > 0, 'MCP 工具查得到中文显示名（规范第一节）', cnFake);
  ok(typeof fake.description === 'string' && fake.description.includes('在正在开的 Blender 里跑一段 Python'), 'MCP 工具描述带中文一句话', fake.description);

  /* ── ② 内置工具每个都有中文显示名 ── */
  const schemas = T.enabledToolSchemas('');
  const names = schemas.map((s) => s && s.function && s.function.name).filter(Boolean);
  ok(names.length >= 90, '已启用工具数正常（模型手里约 ' + names.length + ' 个）', String(names.length));
  const noCn = names.filter((n) => !(F.featureNameOfTool(n) || '').trim());
  ok(noCn.length === 0, '每个已启用工具都有中文显示名', noCn.join(', '));
  const expandCn = F.featureNameOfTool('expand_tools');
  ok(Boolean(expandCn && expandCn.trim() && /[\u4e00-\u9fff]/.test(expandCn)), '元工具 expand_tools 也有中文显示名', expandCn);

  /* ── ③ 存根化：只有带中文名的工具能被存根；存根描述非空且 ≤ 130 字 ── */
  const { applyDeferral } = D;
  const r = applyDeferral(schemas, new Set());
  const stubNoCn = r.deferredNames.filter((n) => !(F.featureNameOfTool(n) || '').trim());
  ok(stubNoCn.length === 0, '被存根化的工具都有中文名', stubNoCn.join(', '));
  const stubMap = new Map(r.schemas.map((s) => [s.function.name, s.function.description || '']));
  const badStub = r.deferredNames.filter((n) => { const d = stubMap.get(n) || ''; return !d.trim() || d.length > 130; });
  ok(badStub.length === 0, '存根描述非空且不超长（' + r.deferredNames.length + ' 个存根）', badStub.join(', '));
  ok(!r.deferredNames.includes(fake.name), '刚登记的 MCP 工具不被存根化（已在常驻集）', fake.name);

  /* ── ④ 规范文件在册且含三要素 ── */
  const specPath = join(ROOT, 'docs', '工具上架规范.md');
  ok(existsSync(specPath), '规范文件在册（docs/工具上架规范.md）');
  if (existsSync(specPath)) {
    const { readFileSync } = await import('node:fs');
    const spec = readFileSync(specPath, 'utf8');
    ok(spec.includes('工具名要是中文'), '规范含「工具名要是中文」');
    ok(spec.includes('摆在她面前') || spec.includes('摆到小鱼面前') || spec.includes('主动让工具摆在'), '规范含「摆在面前」条');
    ok(spec.includes('uvx mcp-for-blender setup') || spec.includes('mcp-for-blender setup'), '规范含 Blender setup 命令');
  }
} catch (e) {
  fail++;
  console.log('FAIL  工具面行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 600));
} finally {
  try { rmSync(tmp, { recursive: true, force: true }); } catch {}
}

console.log('\n' + pass + ' 过 / ' + fail + ' 败');
process.exit(fail ? 1 : 0);
