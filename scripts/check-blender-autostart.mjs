#!/usr/bin/env node
/**
 * check-blender-autostart.mjs — 【1.1.128】Blender MCP 连不上时自动找/拉起 Blender 的门禁。
 *
 * 守三件事：
 *   ① src/blender-launch.mjs 探测/端口检查/拉起结果说明（隔离 dataDir 真跑，不真弹 Blender）；
 *   ② src/mcp.mjs 调 blender 工具撞连接失败 → ensureBlenderRunning() → 等 800ms 重试一次，
 *      仍失败把「找到哪/卡在哪/下一步」写给模型；且这类普通「没开 Blender」不报 fix-ticket；
 *   ③ 模型页厂商预设新增「sharellm聚合」（https://sharellm.net/v1，match sharellm）。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = (p) => readFileSync(join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, extra) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? ' :: ' + String(extra).slice(0, 220) : '')); }
};

const tmp = mkdtempSync(join(tmpdir(), 'xy-bldauto-'));
mkdirSync(join(tmp, '.state'), { recursive: true });
process.env.MINI_AGENT_DATA = tmp;
const fakeExe = join(tmp, 'blender.exe');
writeFileSync(fakeExe, 'fake');
process.env.XY_BLENDER_EXE = fakeExe;
const B = await import(pathToFileURL(join(ROOT, 'src', 'blender-launch.mjs')).href + '?t=' + Date.now());

console.log('== ① 自动探测与端口检查 ==');
{
  ok(B.findBlenderExe() === fakeExe, 'XY_BLENDER_EXE 覆盖生效且返回全路径', B.findBlenderExe());
  let saved = {};
  try { saved = JSON.parse(readFileSync(join(tmp, '.state', 'blender.json'), 'utf8')); } catch {}
  ok(saved.exe === fakeExe, '探测到的路径记进 .state/blender.json（下次直接复用）', JSON.stringify(saved).slice(0, 80));
  delete process.env.XY_BLENDER_EXE;
  const again = B.findBlenderExe();
  ok(again === fakeExe, '去掉覆盖后从 .state/blender.json 缓存读回', again);
  const real = B.findBlenderExe();
  ok(!real || existsSync(real), '本机探测结果若存在则文件真实存在', real);

  const closed = await new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  ok((await B.portOpen(closed, '127.0.0.1', 300)) === false, '未监听端口 portOpen=false');
  const srv = net.createServer((c) => c.end());
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  const openPort = srv.address().port;
  ok((await B.portOpen(openPort, '127.0.0.1', 500)) === true, '已监听端口 portOpen=true');
  const already = await B.ensureBlenderRunning({ port: openPort });
  ok(already.ok === true && already.alreadyRunning === true, '9876/目标端口已开 → ensure 直接过，不重复拉起', JSON.stringify(already));
  await new Promise((res) => srv.close(res));

  const dry = await B.ensureBlenderRunning({ port: closed, exe: fakeExe, dryRun: true });
  ok(dry.ok === true && dry.dryRun === true && dry.wouldLaunch === true && dry.exe === fakeExe, '端口没开 → 命中已找到的 exe 并给出 wouldLaunch（dryRun 不真弹窗口）', JSON.stringify(dry));
  ok(/已找到 Blender/.test(B.explainBlenderEnsure(dry)), 'explain 演练结果有说明');

  ok(/自动找 Blender 没找到/.test(B.explainBlenderEnsure({ ok: false, reason: 'blender-not-found' })), '没找到说明列出查过哪些位置');
  ok(/MCP for Blender/.test(B.explainBlenderEnsure({ ok: false, reason: 'running-no-addon', exe: 'x' })), 'Blender 开着没开端口 → 教去 N 面板 Start MCP Server / 启用插件');
  ok(/Start MCP Server/.test(B.explainBlenderEnsure({ ok: false, reason: 'port-not-open', exe: 'x', waitedMs: 5000, addon: [] })), '拉起后端口不开也有明确下一步');
  ok(Array.isArray(B.findBlenderAddonCopies()), '插件副本检测函数可用（返回数组）');
}

console.log('== ② mcp.mjs 接线（连接失败自动拉起并重试一次） ==');
{
  const mcp = R('src/mcp.mjs');
  ok(/async function callExternal\(serverId, toolName, args\)/.test(mcp) && /ensureBlenderRunning\(\{\}\)/.test(mcp),
    'callExternal 对 blender 调 ensureBlenderRunning 自动拉起');
  ok(/isBlenderConnFail\(first\)/.test(mcp) && /const second = await callExternalOnce\(serverId, toolName, args\)/.test(mcp)
    && /if \(!isBlenderConnFail\(second\)\) return second/.test(mcp),
    '拉起后等 800ms 把同一次调用重试一次（仍失败才带说明返回）');
  ok(/Could not connect to Blender|Connection refused/.test(mcp) && /localhost:9876/.test(mcp), '识别「连不上 Blender/9876」的报错特征');
  ok(/\[程序自动处理·Blender\]/.test(mcp) && /explainBlenderEnsure/.test(mcp), '仍失败时把「找到哪/卡在哪/下一步」写进给模型的输出');
  ok(/if \(serverId !== 'blender'\) \{[\s\S]{0,120}reportFixTicket/.test(mcp) || /!\s*\(serverId === 'blender' && isBlenderConnFail/.test(mcp),
    '普通「Blender 没开」不报 fix-ticket（别造报错工单噪声）');
}

console.log('== ③ 模型页「sharellm聚合」预设 ==');
{
  const html = R('public/index.html');
  ok(/key:\s*'sharellm',\s*name:\s*'sharellm聚合'/.test(html), 'PROVIDERS 有 sharellm聚合 条目');
  ok(/name:\s*'sharellm聚合',\s*base:\s*'https:\/\/sharellm\.net\/v1'/.test(html), '预设地址 https://sharellm.net/v1');
  ok(/name:\s*'sharellm聚合'[\s\S]{0,160}match:\s*\/sharellm\/i/.test(html), '按地址认厂商 match=/sharellm/i（.net/.cn 都认）');
  ok(/name:\s*'sharellm聚合'[\s\S]{0,260}models:\s*\[/.test(html), '预设带常见模型建议列表');
}

console.log(`\nBlender 自动探测/拉起 + sharellm聚合 预设：${pass} 过 / ${fail} 挂`);
try { rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
