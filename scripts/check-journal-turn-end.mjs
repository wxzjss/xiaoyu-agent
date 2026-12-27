/**
 * 【#478-丙】journal turn/end 事件接线门禁
 *
 * 红线：这一轮收尾的影子日志（turn/end）四路必须齐。缺口史——事件类型在
 * JOURNAL_TYPES 里躺了很久（journal.mjs:53-54），服务端却从来没有调用点，
 * 排查时 turn 开了头、结不了尾。2026-12-27 补：server.mjs 在 noteTurnDigest
 * 的四个调用点紧邻补 emitTurnEndJournal（排查旁路，不进上下文）。
 *
 * 三段断言：
 *   ① 静态：四个 noteTurnDigest 调用点附近各有一处 emitTurnEndJournal
 *   ② 行为：隔离实例发一轮短对话 → journals/<sid>.jsonl 出现 type=turn/end
 *   ③ 红线：journal.mjs 不 import server/tools（纯旁路不反向依赖）
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIsolated } from './_test-instance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let pass = 0, fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + String(detail) + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + String(detail) : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + String(detail) : '')); }
}

/* ══ ① 静态：四路收尾点附近均有 turn/end emit ════════════════ */
const serverSrc = readFileSync(join(ROOT, 'src', 'server.mjs'), 'utf8');
ok('server.mjs 顶部 import 了 appendJournal（来自 harness/journal.mjs）',
  /import\s*\{\s*appendJournal\s*\}\s*from\s*'\.\/harness\/journal\.mjs'/.test(serverSrc));
ok('emitTurnEndJournal 助手存在且写 turn/end',
  /function emitTurnEndJournal\(/.test(serverSrc) && /appendJournal\(sessionId,\s*'turn\/end'/.test(serverSrc));

const PHASES = ['queued', 'resume', 'media-fail', 'main'];
for (const ph of PHASES) {
  const re = new RegExp("emitTurnEndJournal\\(sessionId,\\s*'" + ph + "'");
  ok("收尾点 emit 发 '" + ph + "' 路事件", re.test(serverSrc));
}
const emitCount = (serverSrc.match(/emitTurnEndJournal\(sessionId,\s*'/g) || []).length;
ok('emit 调用点合计 4 处（叫醒/续跑/媒体失败/主轮）', emitCount === 4, '实际=' + emitCount);

/* emit 必须紧邻 noteTurnDigest 调用点（同口径对齐，别各写各的） */
{
  const lines = serverSrc.split('\n');
  const noteIdx = lines.map((l, i) => (/noteTurnDigest\(sessionId/.test(l) ? i : -1)).filter((i) => i >= 0);
  let near = 0;
  for (const i of noteIdx) {
    const win = lines.slice(Math.max(0, i - 3), i + 4).join('\n');
    if (/emitTurnEndJournal\(/.test(win)) near++;
  }
  /* noteTurnDigest 定义行不算调用点，调用点是 4 处 */
  ok('每个 noteTurnDigest 调用点 3 行内邻近有 emit（同段同口径）', near >= 4, '邻近命中=' + near + '，调用点=' + noteIdx.length);
}

/* ══ ③ 红线：journal 不反向依赖 server/tools ════════════════ */
{
  const jSrc = readFileSync(join(ROOT, 'src', 'harness', 'journal.mjs'), 'utf8');
  const imports = (jSrc.match(/^\s*import\s+[^;]+;/gm) || []).join('\n');
  ok('journal.mjs 不 import server.mjs / tools.mjs',
    !/server\.mjs|tools\.mjs/.test(imports), imports.replace(/\n/g, ' ') || '（无 import 命中）');
}

/* ══ ② 行为：真发一轮，journal 里要有 turn/end ══════════════ */
let iso = null;
try {
  iso = await startIsolated({ appPort: 8807, browser: false });
  const BASE = iso.base;
  const api = async (path, opt) => {
    const r = await fetch(BASE + path, { headers: { 'Content-Type': 'application/json' }, ...opt });
    const t = await r.text();
    let j = null; try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  const created = await api('/api/sessions/new', { method: 'POST', body: JSON.stringify({ title: '__journal_turn_end__' }) });
  const sid = created.j?.session?.id || created.j?.id;
  ok('隔离实例建会话成功', !!sid, sid || created.t.slice(0, 120));

  if (sid) {
    const r = await fetch(BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: '就说一个字：好' }),
    });
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
    }

    const jf = join(iso.dataDir, '.state', 'journals', sid + '.jsonl');
    ok('journals/<sid>.jsonl 已落盘', existsSync(jf), jf);
    let rows = [];
    if (existsSync(jf)) {
      rows = readFileSync(jf, 'utf8').split(/\r?\n/).filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter(Boolean);
    }
    const ends = rows.filter((x) => x.type === 'turn/end');
    ok('journal 出现 type=turn/end 行', ends.length >= 1, 'turn/end 共 ' + ends.length + ' 行，总 ' + rows.length + ' 行');
    ok('turn/end 行含 sessionId', ends.some((x) => x.sessionId === sid));
    ok('turn/end 载荷含机械事实（ts/ok/phase）',
      ends.some((x) => x.payload && typeof x.payload.ts === 'number' && 'ok' in x.payload && typeof x.payload.phase === 'string'),
      ends.length ? JSON.stringify(ends[0].payload) : '无行');
    ok('turn/end 载荷不抄正文（无 content 字段）',
      ends.every((x) => !(x.payload && 'content' in x.payload)));
  }
} catch (e) {
  ok('行为段无异常', false, String((e && e.message) || e).slice(0, 300));
} finally {
  if (iso) { try { await iso.stop(); } catch {} }
}

console.log('');
if (fail === 0) {
  console.log('journal turn/end：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('journal turn/end：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}
