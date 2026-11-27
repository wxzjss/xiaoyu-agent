/**
 * check-worker-progress.mjs — 守「子Agent 干活时点开能看到内容」。
 *
 * 主人 2026-11-23 报：「子Agent干活时，点击展开看不到干活的内容」。
 * 查下来是两条断链，这条门禁把两条都钉住：
 *
 *   ① 底部【⚑ N 个在后台干活…】的卡读 `/api/team/workers` 的 `workers[].progress`，
 *      而 team.mjs 的 onProgress 只把进度推给实时事件流 + 内存 trace，
 *      **从没写进名册** → progress 不存在 → 展开一片空白。
 *   ② 历史快照 workersSnapshot 里把 `{at,line}` 对象直接 `String(x)` →
 *      全是 `[object Object]`，展开等于没内容。
 *
 * 这里用临时数据目录起真代码（task-mode.mjs），造一份名册，逐条断言。
 * 不启服务、不连模型，毫秒级。
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra === undefined ? '' : '  → ' + String(extra).slice(0, 300))); }
};

const SID = 'probe-sess-1';
const WID = 'w1';
const dataDir = mkdtempSync(join(tmpdir(), 'xy-worker-prog-'));
process.env.MINI_AGENT_DATA = dataDir;

console.log('子Agent 进度可见性检查（临时数据目录 ' + dataDir + '）');

try {
  /* 先 import，拿到 config 真正解析出来的花名册目录（别自己拼路径猜） */
  const tm = await import(pathToFileURL(join(process.cwd(), 'src/task-mode.mjs')).href);
  const dir = tm.workersPath();
  mkdirSync(dir, { recursive: true });
  /* 一份"正在跑、还没有任何 progress"的名册 —— 就是主人遇到的那个状态 */
  /* 花名册是 { workers: [...] } —— 不是裸数组（readWorkers 只认这个形状） */
  writeFileSync(join(dir, SID + '.json'), JSON.stringify({ workers: [{
    id: WID, name: '小鲸', status: 'running', startedAt: Date.now() - 5000,
    lastBeatAt: Date.now(), rounds: 1, tools: 0, said: '', progress: [],
  }] }), 'utf8');

  /* ② 历史快照：progress 里是 {at,line}，steps 必须拿到 line 本身 */
  tm.noteWorkerProgress(SID, WID, '读文件：src/server.mjs');
  tm.noteWorkerProgress(SID, WID, '跑命令：node --check');
  const snap = tm.workersSnapshot(SID);
  const card = snap.find((w) => String(w.id) === WID);
  ok(!!card, '历史快照里有这张 worker 卡');
  const texts = (card && card.steps || []).map((s) => String(s.t || ''));
  ok(texts.length === 2, '快照里带上了两条进度', '实际 ' + texts.length);
  ok(!texts.some((t) => t.indexOf('[object Object]') >= 0), '没有 [object Object]（老 bug 已修）', texts.join(' | '));
  ok(texts[0] === '读文件：src/server.mjs', '进度正文取的是 line 字段', JSON.stringify(texts[0]));

  /* ① 名册（TeamBar 的数据源）：progress 必须是 {at,line} 数组，前端才好映射 */
  const list = tm.listWorkers(SID);
  const w = list.find((x) => String(x.id) === WID);
  ok(Array.isArray(w && w.progress) && w.progress.length === 2, '名册里 progress 已落盘（底部那条卡靠它）',
    w && Array.isArray(w.progress) ? w.progress.length + ' 条' : '没有 progress');
  ok(w && w.progress && typeof w.progress[0] === 'object' && typeof w.progress[0].line === 'string',
    'progress 每条都是 { at, line }（前端 map 得到）', JSON.stringify(w && w.progress && w.progress[0]));

  /* ① 的接线：team.mjs 的 onProgress 必须真的调它，否则又只剩实时流里有 */
  const teamSrc = readFileSync(join(process.cwd(), 'src/team.mjs'), 'utf8');
  ok(/onProgress:\s*\(line\)\s*=>\s*\{[\s\S]{0,1500}noteWorkerProgress\(sid,\s*key,\s*line\)/.test(teamSrc),
    'team.mjs 的 onProgress 会写名册（不是只推实时事件）');

  /* 【2026-11-23 主人钦点·可见条数不设限】
   * 断言反过来：塞 400 条之后必须**一条不少地留着**（老的 40 条截断已经拆掉），
   * 同时仍有一个防爆上限（2000），别让跑几小时的长活把名册刷成几十 MB。 */
  for (let i = 0; i < 400; i++) tm.noteWorkerProgress(SID, WID, 'step-' + i);
  const after = tm.listWorkers(SID).find((x) => String(x.id) === WID);
  const cnt = after && Array.isArray(after.progress) ? after.progress.length : -1;
  ok(cnt > 400 - 50, '进度不再被截到几十条（显示条数不设限）', cnt + ' 条');
  ok(cnt >= 402 && cnt <= 2000, '仍留一个防爆上限（≤2000），不会无限长', cnt + ' 条');
} catch (e) {
  fail++;
  console.log('  [!!] 检查本身挂了：' + (e && e.message ? e.message : e));
} finally {
  try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); } catch (e) {}
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
