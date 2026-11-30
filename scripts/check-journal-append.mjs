import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

/**
 * 【P1-5 + P2-6】影子日志 append-only —— 门禁
 *
 * 这个模块的价值全在「**它坏了不影响主流程**」。所以门禁的重点不是
 * 「能不能写出一条日志」（那太容易了），而是：
 *
 *   · 类型非法时**拒写但不抛**
 *   · payload 循环引用时**不抛**
 *   · dataDir 不可写时**不抛**
 *   · sessionId 带 `../` 时**写不到外面去**
 *   · 超 8MB 时**滚得对、只留 3 个**
 *
 * 任何一条退化成「抛异常」，就意味着哪天日志模块出问题，
 * 主人那一轮回答会跟着一起挂掉 —— 那比没有日志严重得多。
 *
 * 12 条（计划书要求）+ 补充。全部用临时目录，绝不往真实 .state 写测试数据。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const bad = [];
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✓ ' + name + (detail ? '  （' + detail + '）' : '')); }
  else { fail++; bad.push(name + (detail ? ' —— ' + detail : '')); console.log('  ✗ ' + name + (detail ? ' —— ' + detail : '')); }
}
function note(s) { console.log('    · ' + s); }

/* 隔离数据目录 —— 必须用 MINI_AGENT_DATA（写成别的名字会静默落到真实目录） */
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-journal-'));
process.env.MINI_AGENT_DATA = DIR;

const J = await import(pathToFileURL(path.join(ROOT, 'src', 'harness', 'journal.mjs')).href);
const { appendJournal, readJournal, journalPath, listJournalFiles, safeSessionId, JOURNAL_TYPES, _resetJournalDedup, _JOURNAL_LIMITS } = J;

const SID = 'test-session';

/* ══ 1. 12 个类型常量齐全 ═════════════════════════════════════ */
{
  ok('JOURNAL_TYPES 是数组', Array.isArray(JOURNAL_TYPES));
  ok('正好 12 个类型', JOURNAL_TYPES.length === 12, '实际=' + JOURNAL_TYPES.length);
  const want = ['turn/start', 'turn/end', 'step/start', 'step/end', 'user/message',
    'assistant/message', 'tool/call', 'tool/result', 'compaction/start', 'compaction/end',
    'tools/changed', 'error'];
  const missing = want.filter((t) => !JOURNAL_TYPES.includes(t));
  ok('计划书点名的 12 个一个不少（含 P2-6 的 tools/changed）', missing.length === 0,
    missing.length ? '缺=' + missing.join(',') : '12/12');
  ok('JOURNAL_TYPES 被冻结（防运行时被改）', Object.isFrozen(JOURNAL_TYPES));
}

/* ══ 2. 合法类型能写 / 非法类型拒写且不抛 ══════════════════════ */
{
  _resetJournalDedup();
  const r = appendJournal(SID, 'turn/start', { round: 1 });
  ok('合法类型写得进去（返回 true）', r === true, '返回=' + r);

  let threw = null;
  let r2 = null;
  try { r2 = appendJournal(SID, 'bogus/type', { x: 1 }); } catch (e) { threw = e; }
  ok('非法类型不抛异常', threw === null, threw ? String(threw.message) : '');
  ok('非法类型拒写（返回 false）', r2 === false, '返回=' + r2);

  /* 写进去的那条能读回来 */
  const lines = readJournal(SID, 10);
  ok('readJournal 读得回刚才那条', lines.length === 1 && lines[0].type === 'turn/start',
    '条数=' + lines.length);
}

/* ══ 3. 记录四个字段都在 ══════════════════════════════════════ */
{
  const [rec] = readJournal(SID, 1);
  ok('记录有 ts（数字）', typeof rec.ts === 'number' && rec.ts > 0, 'ts=' + (rec && rec.ts));
  ok('记录有 sessionId', rec.sessionId === SID, '实际=' + (rec && rec.sessionId));
  ok('记录有 type', rec.type === 'turn/start');
  ok('记录有 payload', rec.payload && rec.payload.round === 1, JSON.stringify(rec.payload));
}

/* ══ 4. 一行一条合法 JSON ════════════════════════════════════ */
{
  appendJournal(SID, 'step/start', { n: 2, text: '第二行\n换行符里有 \r\n 也要能存' });
  appendJournal(SID, 'step/end', { n: 2, 中文: '键名是中文也行' });
  const raw = fs.readFileSync(journalPath(SID), 'utf8').split(/\r?\n/).filter(Boolean);
  let parsed = 0;
  for (const l of raw) {
    try { JSON.parse(l); parsed++; } catch {}
  }
  /**
   * 这条防的是「payload 里带换行把一条日志劈成两行」——
   * 那种坏日志读的时候会静默丢，排查时最坑。
   */
  ok('每一行都能独立 JSON.parse（payload 里的换行没劈开日志）', parsed === raw.length,
    parsed + '/' + raw.length);
}

/* ══ 5. 幂等：同键连写两次只留一行 ════════════════════════════ */
{
  _resetJournalDedup();
  const before = readJournal(SID, 999).length;
  const a = appendJournal(SID, 'tool/call', { name: 'read_file', args: { path: 'a.txt' } });
  const b = appendJournal(SID, 'tool/call', { name: 'read_file', args: { path: 'a.txt' } });
  const after = readJournal(SID, 999).length;
  ok('第一次写成功', a === true);
  ok('第二次同键被幂等挡掉（返回 false）', b === false, '返回=' + b);
  ok('盘上只多了一行（同键不重复写）', after - before === 1, '多了 ' + (after - before) + ' 行');

  /* 键不同就要能写 */
  const c = appendJournal(SID, 'tool/call', { name: 'read_file', args: { path: 'b.txt' } });
  ok('参数不同 → 另一条，写得进去', c === true);
}

/* ══ 5b. 幂等只在**同一个会话**内生效，不许跨会话吞 ══════════════ */
{
  /**
   * 【2026-11-30 加·去重键漏了 sessionId】
   *
   * 原来键是 `t + '|' + JSON.stringify(payload)` —— 不含会话，
   * 而写入目标是 `journalPath(sessionId)`（每个会话一个文件）。
   * 于是 A、B 两个会话同一轮都截断 3 条 → payload 都是 `{"count":3}`
   * → 键相同 → **B 那条被当成重复、静默丢弃**，B 的日记里就没有这次截断。
   *
   * 危害不大但位置很坏：影子日志正是「出了问题才来翻」的那条路，
   * 翻到空白还会让人误判成「没发生过」。
   */
  _resetJournalDedup();
  const A = '__jnl_sid_a__';
  const B = '__jnl_sid_b__';
  const payload = { count: 3 };

  const a1 = appendJournal(A, 'compaction/end', payload);
  const b1 = appendJournal(B, 'compaction/end', payload);
  ok('两条完全同形的事件，写进两个会话都成功', a1 === true && b1 === true,
    'A=' + a1 + ' B=' + b1 + '（B 被吞掉就是去重键漏了 sessionId）');

  const aRows = readJournal(A, 999).filter((r) => r.type === 'compaction/end');
  const bRows = readJournal(B, 999).filter((r) => r.type === 'compaction/end');
  ok('两个会话的日记文件里各有一行', aRows.length === 1 && bRows.length === 1,
    'A 有 ' + aRows.length + ' 行 / B 有 ' + bRows.length + ' 行');

  /* 同一个会话里同键仍然要被挡（别为了修跨会话把幂等弄丢） */
  const a2 = appendJournal(A, 'compaction/end', payload);
  ok('同一个会话内同键仍然被幂等挡掉', a2 === false, '返回=' + a2);
}

/* ══ 6. 不污染 messages（入参对象不许被改） ════════════════════ */
{
  _resetJournalDedup();
  /**
   * 这条防的是「顺手给 payload 挂个 ts 字段」这种写法 ——
   * 调用方传进来的常是活的消息对象，被挂了字段就会一路落盘。
   */
  const payload = { role: 'assistant', content: '我在干活', tool_calls: [{ id: 'c1' }] };
  const snapshot = JSON.stringify(payload);
  appendJournal(SID, 'assistant/message', payload);
  ok('payload 在调用前后逐字节相同（没被挂字段/改内容）',
    JSON.stringify(payload) === snapshot, JSON.stringify(payload).slice(0, 80));
  /**
   * 【断言修正记录】第一版是「源码里不许出现 messages / agent.mjs 字样」，红了 ——
   * 因为模块自己的**注释**里就写着「不碰 messages」「不该让主人那一轮回答失败」。
   * 注释里出现这些词恰恰说明它知道自己不该碰，拿注释判红纯属误伤。
   *
   * 正确判据：只看 **import 语句**（真正会建立依赖的地方）。
   */
  const jSrc = fs.readFileSync(path.join(ROOT, 'src', 'harness', 'journal.mjs'), 'utf8');
  const imports = (jSrc.match(/^\s*import\s+[^;]+;/gm) || []).join('\n');
  ok('import 里没有 agent.mjs / sessions-core（从依赖上就碰不到历史）',
    !/agent\.mjs|sessions-core/.test(imports), imports.replace(/\n/g, ' '));
  ok('只 import 了 fs / path / config 三个（依赖面干净）',
    (imports.match(/from\s+'/g) || []).length === 3,
    '实际 import 条数=' + (imports.match(/from\s+'/g) || []).length);
}

/* ══ 7. 异常不外泄 ═══════════════════════════════════════════ */
{
  /* 7a 循环引用 payload */
  _resetJournalDedup();
  const cyc = { a: 1 };
  cyc.self = cyc;
  let threw = null;
  let r = null;
  try { r = appendJournal(SID, 'error', cyc); } catch (e) { threw = e; }
  ok('payload 循环引用 → 不抛', threw === null, threw ? String(threw.message) : '');
  ok('payload 循环引用 → 返回 false（写不出合法 JSON）', r === false, '返回=' + r);

  /* 7b 类型不是字符串 */
  threw = null;
  try { appendJournal(SID, null, { x: 1 }); appendJournal(SID, 123, { x: 1 }); } catch (e) { threw = e; }
  ok('type 传 null / 数字 → 不抛', threw === null, threw ? String(threw.message) : '');

  /* 7c payload 是 undefined */
  threw = null;
  try { appendJournal(SID, 'turn/end', undefined); } catch (e) { threw = e; }
  ok('payload 是 undefined → 不抛', threw === null, threw ? String(threw.message) : '');

  /* 7d sessionId 是奇怪的东西 */
  threw = null;
  try {
    appendJournal({ toString() { throw new Error('故意的'); } }, 'error', { x: 1 });
  } catch (e) { threw = e; }
  ok('sessionId 的 toString 会抛 → 外层也不抛（整个函数被 try 包住）',
    threw === null, threw ? String(threw.message) : '');
}

/* ══ 8. sessionId 消毒：写不到 journals 目录外面 ══════════════ */
{
  const dir = path.dirname(journalPath('x'));
  const cases = ['../../evil', '..\\..\\evil', '/etc/passwd', 'C:\\Windows\\evil',
    'a/b/c', '.', '..', '', null, undefined];
  let leaked = [];
  for (const c of cases) {
    const safe = safeSessionId(c);
    const p = path.join(dir, safe + '.jsonl');
    /* 规范化之后必须仍在 journals 目录里 */
    const rel = path.relative(dir, p);
    if (rel.startsWith('..') || path.isAbsolute(rel)) leaked.push(String(c) + ' → ' + p);
    /* 也不许出现路径分隔符 */
    if (/[\\/]/.test(safe)) leaked.push(String(c) + ' → ' + safe);
  }
  ok('10 种危险 sessionId 全被消毒在 journals 目录内', leaked.length === 0,
    leaked.length ? leaked.join(' | ') : '10/10');

  ok('空 sessionId 回落到 _default', safeSessionId('') === '_default');
  ok('`..` 被消毒（不剩纯点）', safeSessionId('..') !== '..', '→ ' + safeSessionId('..'));
  ok('超长 sessionId 被截断到 120', safeSessionId('x'.repeat(300)).length === 120,
    '实际长度=' + safeSessionId('x'.repeat(300)).length);

  /* 真写一次，确认没落到外面 */
  _resetJournalDedup();
  const before = fs.existsSync(path.join(DIR, 'evil.jsonl')) || fs.existsSync(path.join(DIR, '..', 'evil.jsonl'));
  appendJournal('../../evil', 'error', { probe: 1 });
  const after = fs.existsSync(path.join(DIR, 'evil.jsonl')) || fs.existsSync(path.join(DIR, '..', 'evil.jsonl'));
  ok('真写 `../../evil` 没把文件写到 dataDir 根上', before === after);
}

/* ══ 9. 上限与滚动 ═══════════════════════════════════════════ */
{
  const { MAX_BYTES, MAX_FILES } = _JOURNAL_LIMITS;
  ok('上限常量对得上（8MB / 3 个）', MAX_BYTES === 8 * 1024 * 1024 && MAX_FILES === 3,
    'MAX_BYTES=' + MAX_BYTES + ' MAX_FILES=' + MAX_FILES);

  const sid = 'roll-session';
  const file = journalPath(sid);
  _resetJournalDedup();
  /* 直接造一个超限文件（比真写 8MB 快得多） */
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(MAX_BYTES + 1024), 'utf8');
  const sizeBefore = fs.statSync(file).size;
  ok('伪造的超限文件确实超了', sizeBefore > MAX_BYTES, sizeBefore + ' > ' + MAX_BYTES);

  /**
   * 滚动检查有 200ms 节流（热路径不该每条都 statSync）。
   * 测试里要绕过它 —— 直接等过窗口。
   */
  await new Promise((r) => setTimeout(r, 260));
  const wrote = appendJournal(sid, 'turn/start', { after: 'oversize' });
  ok('超限之后下一条仍写得进去（不因为滚动失败就丢日志）', wrote === true, '返回=' + wrote);

  const rolled = fs.existsSync(file + '.1');
  ok('超限触发了滚动（生成 .1）', rolled);
  ok('滚动后当前文件变小了', fs.existsSync(file) && fs.statSync(file).size < MAX_BYTES,
    fs.existsSync(file) ? fs.statSync(file).size + ' bytes' : '文件没了');
  ok('滚动后那条新日志在当前位置里', readJournal(sid, 1).some((x) => x && x.payload && x.payload.after === 'oversize'));

  /* 再滚两次，验「最多留 3 个」 */
  for (let k = 0; k < 2; k++) {
    await new Promise((r) => setTimeout(r, 260));
    /* 每次先把当前撑爆 */
    try {
      const st = fs.existsSync(file) ? fs.statSync(file).size : 0;
      if (st <= MAX_BYTES) fs.appendFileSync(file, 'y'.repeat(MAX_BYTES + 1024 - st), 'utf8');
    } catch {}
    appendJournal(sid, 'turn/end', { roll: k });
  }
  const files = listJournalFiles(sid);
  ok('滚动多次之后最多 3 个文件（当前 + .1 + .2）', files.length <= 3,
    '实际 ' + files.length + ' 个：' + files.map((f) => path.basename(f)).join(' '));
  ok('没有出现 .3（超了就是没滚对）', !fs.existsSync(file + '.3'));
}

/* ══ 10. 目录被删掉能自愈 ═════════════════════════════════════ */
{
  const sid = 'self-heal';
  _resetJournalDedup();
  fs.mkdirSync(path.dirname(journalPath(sid)), { recursive: true });
  appendJournal(sid, 'turn/start', { a: 1 });
  ok('先写了一篇', fs.existsSync(journalPath(sid)));

  /* 整份 journals 目录删掉 —— 计划书要求「删掉不影响运行」 */
  try { fs.rmSync(path.join(DIR, '.state', 'journals'), { recursive: true, force: true }); } catch {}
  ok('目录已删掉', !fs.existsSync(path.join(DIR, '.state', 'journals')));

  const r = appendJournal(sid, 'turn/end', { b: 2 });
  ok('删掉目录后再写，自动重建并成功（不用手工 mkdir）', r === true, '返回=' + r);
  ok('重建后日志读得回来', readJournal(sid, 5).length === 1);
}

/* ══ 11. readJournal 边界 ════════════════════════════════════ */
{
  ok('读不存在的会话 → 空数组不抛', Array.isArray(readJournal('never-existed', 10)) && readJournal('never-existed', 10).length === 0);
  ok('n 传 0 / 负数 → 不炸', Array.isArray(readJournal(SID, 0)) && Array.isArray(readJournal(SID, -5)));
  const all = readJournal(SID, 999);
  const last3 = readJournal(SID, 3);
  ok('n 生效（3 条就是 3 条或更少）', last3.length <= 3, '实际=' + last3.length + ' 总=' + all.length);
}

/* ══ 12. 12 个类型每个都真能写一条 ═══════════════════════════ */
{
  const sid = 'all-types';
  _resetJournalDedup();
  let wrote = 0;
  for (const t of JOURNAL_TYPES) {
    if (appendJournal(sid, t, { probe: t })) wrote++;
  }
  ok('12 个类型各写一条，全部成功', wrote === 12, wrote + '/12');
  const back = readJournal(sid, 20);
  ok('回头读也是 12 条', back.length === 12, '实际=' + back.length);
  const types = new Set(back.map((x) => x.type));
  ok('读回来的类型集合跟常量表一致', types.size === 12);
}

/* ══ 13. 全库调用点：字面量类型必须都在合法表里 ═════════════════
 *
 * 【2026-11-30 真缺陷】agent.mjs 原来写的是 'compaction/trimmed'，
 * 而 JOURNAL_TYPES 是 12 个冻结类型、里没有这一个。
 * appendJournal 第一条就是 `if (!TYPE_SET.has(t)) return false;`
 * —— 拒写但不抛，外面又包着 catch {} → **一行日志、一个报错都没有**。
 * 那条影子日志从上线起就从来没写进去过，全库没人发现。
 *
 * 所以这条判据不是「测 appendJournal 能不能写」，而是
 * 「**每一个真实调用点传的类型字符串，都在常量表里**」。
 */
{
  const SRC = path.join(ROOT, 'src');
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); }
      else if (/\.(mjs|cjs|js)$/.test(e.name)) out.push(p);
    }
    return out;
  };
  /* 只剥注释，不碰字符串 —— 否则会像 MEMORY 第 25 条那样把自己埋了 */
  const codeOnly = (src) => String(src)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (t.startsWith('*') || t.startsWith('//')) return '';
      const i = line.indexOf('//');
      return i >= 0 ? line.slice(0, i) : line;
    })
    .join('\n');

  const LEGAL = new Set(JOURNAL_TYPES);
  const sites = [];
  for (const f of walk(SRC)) {
    if (path.basename(f) === 'journal.mjs') continue;  /* 定义处不算调用点 */
    const code = codeOnly(fs.readFileSync(f, 'utf8'));
    /* appendJournal(<会话>, '<类型>' —— 只认字面量第二种参数 */
    const re = /appendJournal\s*\(\s*[^,()]+,\s*'([^']+)'/g;
    let m;
    while ((m = re.exec(code))) sites.push({ f: path.relative(ROOT, f), t: m[1] });
  }

  ok('扫到的调用点不止 0 处（别把正则写歪了）', sites.length >= 1, '共 ' + sites.length + ' 处');
  const illegal = sites.filter((s) => !LEGAL.has(s.t));
  ok('每个调用点的字面量类型都在 JOURNAL_TYPES 里',
    illegal.length === 0,
    illegal.length ? illegal.map((x) => x.f + " → '" + x.t + "'").join('；') : sites.map((s) => s.t).join(', '));

  /* 反向自证：故意造一个非法调用点，判据必须能抓住 */
  const probe = codeOnly("x.appendJournal(sid, 'compaction/trimmed', {});");
  const pm = /appendJournal\s*\(\s*[^,()]+,\s*'([^']+)'/.exec(probe);
  ok('判据本身抓得住非法类型（自证不是恒真）',
    !!pm && !LEGAL.has(pm[1]), pm ? "抓到 '" + pm[1] + "'" : '正则没匹配上');
}

try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}

console.log('');
if (fail === 0) {
  console.log('影子日志：' + pass + '/' + (pass + fail) + ' 全过');
} else {
  console.log('影子日志：' + pass + '/' + (pass + fail) + ' 通过，' + fail + ' 条红');
  for (const b of bad) console.log('  · ' + b);
  process.exit(1);
}