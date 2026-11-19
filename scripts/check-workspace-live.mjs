import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { startIsolated } from './_test-instance.mjs';

/**
 * 工作区按会话分 · 真机端到端（2026-11-18）
 *
 * 纯函数那套在 check-workspace-session.mjs 里已经钉死了，但那只证明「函数算得对」。
 * 这条要看**服务真的按会话落盘**：
 *   ① /api/health?sid=A 和 ?sid=B 报的工作区是两个不同的目录；
 *   ② 两个会话目录都真建出来了；
 *   ③ 拿个坏 sid 打健康接口，退回共享区而不是 500；
 *   ④ @ 提及带 sid 时列的是那个会话自己的文件（她刚生成的东西 @ 得到）。
 *
 * 全程在隔离实例里跑（临时数据目录），绝不碰主人真在用的那份。
 */

let pass = 0, fail = 0;
const bad = [];
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  ✓ ' + name + (extra ? '  ' + extra : '')); }
  else { fail++; bad.push(name + (extra ? ' —— ' + extra : '')); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

let iso = null;
try {
  iso = await startIsolated({ appPort: 8971, cdpPort: 9371 });
  const api = async (p, opt) => {
    const r = await fetch(iso.base + p, opt);
    const t = await r.text();
    let j = null;
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, text: t, json: j };
  };

  console.log('一、健康接口报的是「这个会话自己的」目录');
  const hA = (await api('/api/health?sid=wssess-aaa')).json || {};
  const hB = (await api('/api/health?sid=wssess-bbb')).json || {};
  ok(hA.ok === true && hB.ok === true, '两次健康检查都正常');
  ok(typeof hA.workspace === 'string' && hA.workspace.length > 0, 'A 会话报出了工作区', hA.workspace);
  ok(typeof hB.workspace === 'string' && hB.workspace.length > 0, 'B 会话报出了工作区', hB.workspace);
  ok(hA.workspace !== hB.workspace, '两个会话报的不是同一个目录');
  ok(String(hA.workspace).includes('wssess-aaa') && String(hB.workspace).includes('wssess-bbb'),
    '目录名里带着各自的会话 id');
  const norm0 = (x) => String(x || '').split(String.fromCharCode(92)).join('/').replace(/\/+$/, '');
  ok(norm0(hA.workspaceShared) === norm0(hB.workspaceShared), '共享区那份是同一个（老文件还在一处）');
  ok(norm0(path.dirname(hA.workspace)) === norm0(path.join(hA.workspaceShared, 'sessions')),
    '会话目录就挂在 <共享区>/sessions 底下');

  console.log('\n二、目录是真建出来的');
  ok(fs.existsSync(hA.workspace) && fs.statSync(hA.workspace).isDirectory(), 'A 的目录在磁盘上');
  ok(fs.existsSync(hB.workspace) && fs.statSync(hB.workspace).isDirectory(), 'B 的目录在磁盘上');

  console.log('\n三、坏 sid 不许把接口打挂');
  const hBad = await api('/api/health?sid=' + encodeURIComponent('../evil'));
  ok(hBad.status === 200, '带 ../ 的 sid 照样回 200', String(hBad.status));
  const norm = norm0;
  const hbw = norm(hBad.json?.workspace);
  const hbs = norm(hBad.json?.workspaceShared);
  ok(hbw === hbs, '坏 sid 退回共享区（不是 500，也不是在外面建目录）', hbw + ' vs ' + hbs);
  ok(!fs.existsSync(path.join(hA.workspaceShared, '..', 'evil')), '没在共享区外面建出 evil 目录');

  console.log('\n四、@ 提及按会话列');
  const mine = path.join(hA.workspace, '今天生成的.md');
  fs.writeFileSync(mine, '# 测试\n', 'utf8');
  const m1 = (await api('/api/files/mention?dir=&sid=wssess-aaa&q=今天')).json || {};
  const names1 = (m1.items || []).map((x) => x.name || x.path || '');
  ok(names1.some((n) => String(n).includes('今天生成的')), 'A 会话 @ 得到自己刚生成的文件', names1.join(','));

  /* 【2026-11-18】共享区的老文件也要 @ 得到 —— 只列会话目录的话，
   * 主人那些旧素材一个都找不着（他真实根目录里有 255 个文件）。 */
  fs.writeFileSync(path.join(hA.workspaceShared, '_old_asset.md'), '# 老素材', 'utf8');
  const mOld = (await api('/api/files/mention?dir=&sid=wssess-aaa&q=old_asset')).json || {};
  const oldHits = (mOld.items || []).filter((x) => String(x.name || '').includes('_old_asset'));
  ok(oldHits.length === 1, '@ 提及补上了共享区的老文件');
  ok(oldHits.length === 1 && String(oldHits[0].mark || '').includes('共享区'),
    '@ 到的老文件标了「（共享区）」');
  try { fs.unlinkSync(path.join(hA.workspaceShared, '_old_asset.md')); } catch {}

  const m2 = (await api('/api/files/mention?dir=&sid=wssess-bbb&q=今天')).json || {};
  const names2 = (m2.items || []).map((x) => x.name || x.path || '');
  ok(!names2.some((n) => String(n).includes('今天生成的')), 'B 会话 @ 不到别人会话里的文件', names2.join(','));

  console.log('\n五、预览带 sid 打得开（不带就拒）');
  const pv1 = await api('/api/file?path=' + encodeURIComponent('今天生成的.md') + '&sid=wssess-aaa');
  ok(pv1.status === 200 && pv1.json && pv1.json.kind === 'text', '带 sid 能预览自己会话里的文件', String(pv1.status));
  const pv2 = await api('/api/file?path=' + encodeURIComponent('今天生成的.md') + '&sid=wssess-bbb');
  ok(pv2.status !== 200 || !pv2.json || pv2.json.ok === false || pv2.json.error,
    '别的会话拿着同一路径打不开（分开才有意义）', String(pv2.status));

  try { fs.unlinkSync(mine); } catch {}
} catch (e) {
  fail++;
  bad.push('整条跑挂：' + String(e?.message || e));
  console.log('  ✗ 整条跑挂：' + String(e?.message || e));
} finally {
  try { if (iso) await iso.stop(); } catch {}
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
if (bad.length) { console.log('\n没过的是：'); bad.forEach((b) => console.log('  · ' + b)); }
process.exit(fail ? 1 : 0);
