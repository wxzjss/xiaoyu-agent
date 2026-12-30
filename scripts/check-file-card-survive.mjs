/**
 * check-file-card-survive.mjs — 守「她发来的文件不会消失 / 不会变成打不开的死卡」。
 *
 * 主人 2026-11-23 问：发来的文件在重启、中断、停止时会不会消失？
 * 查下来链路上有三条命脉，这条门禁把它们逐个钉住：
 *
 *   ① **历史投影**：`turn.out` 里的条目要变成卡片；空条目（三个字段全空）不许画
 *      —— 实盘会话 smvvz6wrswasf 里真有一条 `_files:[{}]`，修之前会长出一张
 *      名字叫「文件」、点开 `?path=`（空）的死卡。
 *   ② **兜底箱**：原文件被删/被挪走之后，靠 `.state/outbox` 那一份还能下回来
 *      —— 这是「重启/换机器/临时目录被清」时唯一的保险。
 *   ③ **只靠 key 也能活**：条目里 path 已经不在了，只剩 key，卡片依然要能出。
 *
 * ①走真代码（buildMerged，纯函数，Node 直接跑）；
 * ②③走隔离实例的真 HTTP（不启浏览器、不烧 token）。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startIsolated } from './_test-instance.mjs';

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra === undefined ? '' : '  → ' + String(extra).slice(0, 240))); }
};

console.log('文件卡「不消失」检查');

/* ── ① 历史投影（真代码） ── */
try {
  global.window = global.window || {};
  const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
  const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
  const snap = (turns) => ({
    sid: 's1', turns, live: null, pendingUser: [], notes: [], windowStart: 0,
  });

  const empty = itemsMod.buildMerged(snap([
    { role: 'user', text: '发我点东西', rewindId: 0 },
    { role: 'assistant', text: '这条只有空文件条目。', out: [{}], rewindId: 1 },
  ]));
  const emptyFiles = (empty.items || []).filter((x) => x.kind === 'file');
  ok(emptyFiles.length === 0, '空文件条目不会画成打不开的死卡（修之前会画）', JSON.stringify(emptyFiles));

  const onlyKey = itemsMod.buildMerged(snap([
    { role: 'user', text: '来', rewindId: 0 },
    { role: 'assistant', text: '报告在这。', out: [{ path: '', key: 'o-abc-报告.md', name: '报告.md', size: 12, kind: 'file' }], rewindId: 1 },
  ]));
  const kf = (onlyKey.items || []).filter((x) => x.kind === 'file');
  ok(kf.length === 1, '只剩兜底箱 key 的条目也要出卡（原文件没了也看得到）', JSON.stringify(kf));
  ok(kf[0] && kf[0].fkey === 'o-abc-报告.md', '卡上带着 fkey（前端拿它去兜底箱取）', kf[0] && kf[0].fkey);

  const normal = itemsMod.buildMerged(snap([
    { role: 'user', text: '来', rewindId: 0 },
    { role: 'assistant', text: '给你。', out: [{ path: 'D:/x/report.md', name: 'report.md', size: 9, kind: 'file' }], rewindId: 1 },
  ]));
  const nf = (normal.items || []).filter((x) => x.kind === 'file');
  ok(nf.length === 1 && nf[0].name === 'report.md', '正常条目照旧出卡', JSON.stringify(nf));
} catch (e) {
  fail++;
  console.log('  [!!] ① 历史投影检查挂了：' + (e && e.message ? e.message : e));
}

/* ── ②③ 兜底箱真下载 ── */
const inst = await startIsolated({ browser: false });
try {
  const ob = join(inst.dataDir, '.state', 'outbox');
  mkdirSync(ob, { recursive: true });
  const key = 'o-checkkey-样张.md';
  writeFileSync(join(ob, key), '# 兜底箱\n只要这一份还在，卡片就还能下', 'utf8');

  const r1 = await fetch(inst.base + '/api/attach/outbox-out?key=' + encodeURIComponent(key));
  const t1 = await r1.text();
  ok(r1.status === 200 && t1.indexOf('兜底箱') >= 0, '原文件删了也能从兜底箱下回来', '状态 ' + r1.status);

  const r2 = await fetch(inst.base + '/api/attach/outbox-out?key=' + encodeURIComponent(key) + '&download=1');
  ok(r2.status === 200, '下载模式（带 download=1）也能取到', '状态 ' + r2.status);

  const r3 = await fetch(inst.base + '/api/attach/outbox-out?key=' + encodeURIComponent('../server.mjs'));
  ok(r3.status >= 400, '兜底箱不许跳目录（../ 一律拒绝）', '状态 ' + r3.status);
} catch (e) {
  fail++;
  console.log('  [!!] ② 兜底箱检查挂了：' + (e && e.message ? e.message : e));
} finally {
  try { await inst.stop(); } catch (e) { console.log('  · 临时实例收尾较慢（清扫器会处理）'); }
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
