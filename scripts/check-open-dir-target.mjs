/**
 * check-open-dir-target.mjs —— 「打开工作目录」按钮到底打开哪个目录
 *
 * 【2026-11-25 主人问】「打开工作目录按钮打开的是整体的工作目录吗？如果是，
 * 能打开每个会话自己的工作目录吗？每个会话有自己的工作目录吗？」
 *
 * 查下来是三件事：
 *   ① 每个会话**有**自己的目录（`<共享根>/sessions/<sid>`，2026-11-18 就有了）；
 *   ② 界面右上角那句「工作目录」也早就是会话目录（`/api/health?sid=`）；
 *   ③ **只有按钮还指着共享根** —— 点开是 37 个分不清归属的老文件，
 *      跟屏幕上写的那个路径不是同一个地方。
 *
 * 这条门禁钉死「点下去该落到哪」，三层都验：
 *   一、纯函数 `openTargetFor` —— 带 sid 给会话目录、不带给共享根、坏 sid 如实报 false；
 *   二、源码 —— electron 主进程真的用了它、前端真的把 sid 传下去了、右键开共享区；
 *   三、真机 —— 隔离实例里 /api/health?sid= 报的路径 == openTargetFor 算的路径，
 *      且目录真被建出来了（不然点开会是「路径不存在」）。
 */
import fs from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';

let pass = 0, fail = 0;
const bad = [];
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

const ROOT = process.cwd();
const mainSrc = fs.readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8');
const preloadSrc = fs.readFileSync(join(ROOT, 'electron', 'preload.cjs'), 'utf8');
const indexSrc = fs.readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const wsSrc = fs.readFileSync(join(ROOT, 'src', 'workspace.mjs'), 'utf8');

console.log('一、纯函数 openTargetFor');

const { openTargetFor, sharedWorkspace, workspaceFor, sessionsRoot } = await import('../src/workspace.mjs');
ok(typeof openTargetFor === 'function', 'workspace.mjs 导出了 openTargetFor');

const shared = sharedWorkspace();
const A = openTargetFor('probe-aaa');
const B = openTargetFor('probe-bbb');

ok(A.perSession === true, '带 sid 时 perSession 为真（不是共享根）', 'perSession=' + A.perSession);
ok(A.path !== shared, '带 sid 时打开的不是共享根', A.path);
ok(A.path === join(shared, 'sessions', 'probe-aaa'), '路径就是 <共享根>/sessions/<sid>', A.path);
ok(B.path === join(shared, 'sessions', 'probe-bbb'), '不同会话给不同目录', B.path);
ok(A.path !== B.path, '两个会话的目录不重合');

const none = openTargetFor('');
ok(none.path === shared && none.perSession === false, '不带 sid → 共享根（老行为，能找回老文件）', none.path);

const badSid = openTargetFor('../../etc');
ok(badSid.path === shared && badSid.perSession === false,
  '坏 sid（想跳出去）→ 退回共享根，且如实报 false', badSid.path);

const weird = openTargetFor(undefined);
ok(weird.path === shared && weird.perSession === false, 'undefined 也退回共享根');

ok(shared.startsWith(sessionsRoot().slice(0, shared.length)) && sessionsRoot() === join(shared, 'sessions'),
  'sessionsRoot 就是 <共享根>/sessions', sessionsRoot());

console.log('\n二、源码：按钮这一路真的接上了');

ok(/export function openTargetFor/.test(wsSrc), 'openTargetFor 在 workspace.mjs 里（不是散在 electron 里）');
ok(/openTargetFor\s*\(/.test(mainSrc), 'electron 主进程用了 openTargetFor（不再写死 config.workspace）');
ok(!/shell\.openPath\(config\.workspace\)/.test(mainSrc),
  '主进程里没有「直接打开 config.workspace」那条老写法了');
ok(/ipcRenderer\.invoke\('app:openWorkspace',\s*sessionId/.test(preloadSrc),
  'preload 把 sessionId 透传下去了（以前一个参数都不传）');
ok(/openWorkspace\(sid\)/.test(indexSrc), '前端把当前会话 id 传下去了');
ok(/oncontextmenu/.test(indexSrc) && /openDirNow\(true\)/.test(indexSrc),
  '右键能打开共享区（老文件还能找回来）');
ok(/打开这个会话自己的工作目录/.test(indexSrc), '按钮悬停提示写清「自己的」目录');
ok(/od\.title = '打开这个会话自己的工作目录/.test(indexSrc),
  '悬停提示会写上真实路径（paintHealth 里写）');
ok(/try \{ syncHealth\(\); \} catch/.test(indexSrc),
  '切会话后会重拉 health（否则 title 停在上一条会话）');

console.log('\n三、真机：服务端算的路径跟按钮算的同一个，且目录真建出来了');

let iso = null;
try {
  iso = await startIsolated({ appPort: 8972, browser: false });
  const health = async (sid) => {
    const r = await fetch(iso.base + '/api/health?sid=' + encodeURIComponent(sid));
    return r.json();
  };
  const hA = await health('probe-aaa');
  const hB = await health('probe-bbb');
  ok(hA.ok === true && hB.ok === true, '健康接口两次都正常');
  ok(hA.workspace !== hB.workspace, 'A、B 两个会话报的是不同目录');
  /* 【别拿本进程的 shared 去比】隔离实例跑在临时数据目录里，
   * 这个检查进程的 config 指向仓库的 sandbox —— 两个不是同一个根。
   * 要证的其实是「两边用的是**同一个算法**」，那就以服务端自己报的共享根做基准。 */
  const sharedSrv = String(hA.workspaceShared || '');
  ok(Boolean(sharedSrv), '服务端如实报了共享根（右键那个入口用得上）', sharedSrv);
  ok(hA.workspace === join(sharedSrv, 'sessions', 'probe-aaa'),
    '服务端给 A 的路径就是 <共享根>/sessions/<sid>（跟按钮同一个算法）', hA.workspace);
  ok(hB.workspace === join(sharedSrv, 'sessions', 'probe-bbb'),
    '服务端给 B 的路径就是 <共享根>/sessions/<sid>', hB.workspace);
  ok(fs.existsSync(hA.workspace), 'A 的目录真的建出来了（点开不会说路径不存在）', hA.workspace);
  ok(fs.existsSync(hB.workspace), 'B 的目录真的建出来了');
  /* 不带 sid → 服务端也退回共享根，跟按钮同一个口径 */
  const hNo = await health('');
  ok(hNo.workspace === sharedSrv, '不带 sid 时服务端也退回共享根（按钮那边同理）', hNo.workspace);
} catch (e) {
  fail++; bad.push('真机段炸了：' + (e && e.message ? e.message : e));
  console.log('  ✗ 真机段炸了 → ' + (e && e.message ? e.message : e));
} finally {
  try { if (iso) await iso.stop(); } catch {}
}

console.log('\n── open-dir-target / 打开工作目录：' + pass + '/' + (pass + fail) + ' ──');
if (bad.length) console.log('失败项：\n  · ' + bad.join('\n  · '));
process.exit(fail ? 1 : 0);