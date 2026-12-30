#!/usr/bin/env node
/**
 * check-sysnote-archived —— 量线提醒（user+_sysNote）存档解锁路不得以【主人】上屏（#796，修法A）
 *
 * 根因（#795）：agent 每跑完一个工具 push {role:'user', content:SYS_MID_NOTE+量线,
 * _sysNote:true}。主路径有闸：server.mjs:1080 透传 sysNote、items.js:381 跳过。
 * 存档解锁路漏挡两处：① /api/csum-turns 只挡 assistant+_sysNote，user 束直交；
 * ② items.js archived 分支同样只挡 assistant，user 无条件出条被盖【主人】。
 * 修法A：服务端 csum-turns 补 user+_sysNote 整条 continue；前端 archived 补同口径跳过。
 * 口径不变：模型面 WIRE_KEYS 不含 _sysNote、落盘正则一致——这里只管「不上屏」。
 *
 * 断言：
 *  ① csum-turns 源码闸在册（user+_sysNote continue，注记原文/落盘不删）；
 *  ② items.js archived：user+sysNote 跳过、user 普通消息照常出条、
 *     assistant+sysNote 老口径不回归（真跑 buildMerged）；
 *  ③ 主路径 sysNote 跳过不回归（普通历史 user+sysNote / assistant+sysNote 均不上屏）；
 *  ④ 隔离真接口（仅 qa-run-isolated 下）：直写一段 folded 存档含 user+_sysNote →
 *     GET /api/csum-turns 整条不出、user 普通消息照常出。无隔离则 SKIP 不假绿。
 *
 * 用法：node scripts/check-sysnote-archived.mjs
 */
import { readFileSync as _rfs, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, n, x) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (x !== undefined ? ' :: ' + String(x).slice(0, 300) : '')); }
};

/* ── ① 源码判据 ── */
const server = _rfs(join(ROOT, 'src/server.mjs'), 'utf8');
ok(/m\.role === 'user' && m\._sysNote === true && m\.note !== true\) continue;/.test(server),
  'csum-turns 补 user+_sysNote 整条 continue 闸在册');
ok((server.match(/m\.role === 'assistant' && m\._sysNote === true && m\.note !== true\) continue;/g) || []).length >= 2,
  'assistant+_sysNote 老闸不回归（publicSession + csum-turns ≥2 处）');
ok(server.includes('量线提醒（user + _sysNote'), '新闸带 #761 对齐注释');

const itemsSrc = _rfs(join(ROOT, 'src-ui/items.js'), 'utf8');
ok(/turn\.role === 'user' && turn\.sysNote\) return out;/.test(itemsSrc),
  'items.js archived 分支补 user+sysNote 跳过');
ok(/turn\.role === 'assistant' && turn\.sysNote\) return out;/.test(itemsSrc),
  'items.js archived assistant+sysNote 老口径仍在');

/* ── ②③ 真行为：buildMerged ── */
try {
  global.window = global.window || {};
  const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
  const snap = (turns) => ({ sid: 'sysnote-archived-test', turns, live: null, pendingUser: [], notes: [], windowStart: 0 });
  const texts = (r) => (r.items || []).flatMap((x) => [String(x.text || ''), ...(Array.isArray(x.bubbles) ? x.bubbles.map(String) : [])]);
  const has = (r, s) => texts(r).some((t) => t.includes(s));
  const SEG = 'seg-2-abcdef0123';

  /* ② archived 分支 */
  const rA = itemsMod.buildMerged(snap([
    { role: 'user', text: '存档里主人真话', archived: true, segId: SEG, segLocal: 0 },
    { role: 'user', sysNote: true, text: '（程序提示：量线提醒探针）', archived: true, segId: SEG, segLocal: 1 },
    { role: 'assistant', text: '存档里她真回复', archived: true, segId: SEG, segLocal: 2 },
    { role: 'assistant', sysNote: true, text: '（主人把这一轮停掉了，活停在这儿，没做完。）', archived: true, segId: SEG, segLocal: 3 },
  ]));
  ok(!has(rA, '量线提醒探针'), 'archived：user+sysNote 整条不上屏（核心①）', JSON.stringify(texts(rA)));
  ok(has(rA, '存档里主人真话'), 'archived：user 普通消息照常出条（不误吞）', JSON.stringify(texts(rA)));
  ok(has(rA, '存档里她真回复'), 'archived：assistant 普通消息照常出条', JSON.stringify(texts(rA)));
  ok(!has(rA, '主人把这一轮停掉了'), 'archived：assistant+sysNote 老口径不回归', JSON.stringify(texts(rA)));

  /* ③ 主路径不回归 */
  const rB = itemsMod.buildMerged(snap([
    { role: 'user', text: '主人真话主路', rewindId: 1 },
    { role: 'user', sysNote: true, text: '（程序提示：量线提醒主路探针）', rewindId: 2 },
    { role: 'assistant', text: '她真回复主路', rewindId: 3 },
  ]));
  ok(!has(rB, '量线提醒主路探针'), '主路径：user+sysNote 跳过不回归', JSON.stringify(texts(rB)));
  ok(has(rB, '主人真话主路') && has(rB, '她真回复主路'), '主路径：普通 user/assistant 照常上屏');
} catch (e) {
  fail++;
  console.log('FAIL  buildMerged 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 400));
}

/* ── ④ 隔离真接口（仅 qa-run-isolated 下）：直写 folded 存档 → /api/csum-turns ──
 * 依赖 _foldedReadMsgs 的盘上格式：找数据目录下 folded 段文件写样本。
 * 找不到格式入口就 SKIP（写明原因），不假绿。函数级构造已由 ①② 覆盖。 */
let skip = null;
try {
  const { requireIsolatedTarget } = await import('./_test-instance.mjs');
  const base = await requireIsolatedTarget();
  const api = async (path, opt) => {
    const r = await fetch(base + path, { headers: { 'Content-Type': 'application/json' }, ...opt });
    const t = await r.text();
    let j = null; try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  const created = await api('/api/sessions/new', {
    method: 'POST',
    body: JSON.stringify({ title: '__sysnote_archived__', opening: false, agentIds: ['xiaoyu'] }),
  });
  const sid = created.j?.session?.id || created.j?.id;
  if (!sid) throw new Error('建会话失败: ' + created.t.slice(0, 200));
  try {
    const dataDir = process.env.XY_TEST_DATA || process.env.MINI_AGENT_DATA || '';
    if (!dataDir) throw new Error('无 XY_TEST_DATA/MINI_AGENT_DATA，跳过直写存档段');
    /* folded 盘上格式（src/folded.mjs 已核）：.state/folded/<sid>/index.json 登记段，
     * <segId>.json 是结构化消息数组（readSegmentMessages 优先读它）。直写一段含
     * user+_sysNote（量线探针）+ user 普通 + assistant_stop 的样本，再走真接口断言。 */
    const segId = 'seg-0-3-' + Date.now();
    const segDir = join(dataDir, '.state', 'folded', sid);
    mkdirSync(segDir, { recursive: true });
    const MARK = '量线存档探针' + Date.now();
    const sample = [
      { role: 'user', content: '存档接口主人真话', at: 1 },
      { role: 'user', content: '（程序提示：' + MARK + '）', _sysNote: true, at: 2 },
      { role: 'assistant', content: '存档接口她真回复', at: 3 },
      { role: 'assistant', content: '（主人把这一轮停掉了，活停在这儿，没做完。）', _sysNote: true, at: 4 },
    ];
    writeFileSync(join(segDir, segId + '.json'), JSON.stringify(sample), 'utf8');
    writeFileSync(join(segDir, 'index.json'), JSON.stringify([{ id: segId, from: 0, to: 3, count: sample.length }]), 'utf8');
    const got = await api('/api/csum-turns?sid=' + encodeURIComponent(sid) + '&seg=' + encodeURIComponent(segId));
    const turns = got.j?.turns;
    ok(got.status === 200 && got.j?.ok === true, '真接口 /api/csum-turns 返回 ok', 'status=' + got.status + ' body=' + got.t.slice(0, 200));
    ok(Array.isArray(turns) && !turns.some((t) => String(t.text || '').includes(MARK)),
      '真接口：user+_sysNote（量线）整条不出（核心断言）', JSON.stringify(turns || []).slice(0, 300));
    ok(Array.isArray(turns) && turns.some((t) => String(t.text || '').includes('存档接口主人真话')),
      '真接口：user 普通消息照常出', JSON.stringify(turns || []).slice(0, 300));
    ok(Array.isArray(turns) && !turns.some((t) => String(t.text || '').includes('主人把这一轮停掉了')),
      '真接口：assistant+_sysNote 老口径不回归', JSON.stringify(turns || []).slice(0, 300));
  } finally {
    await api('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ id: sid }) }).catch(() => null);
  }
} catch (e) {
  skip = e && e.message ? String(e.message) : String(e);
}
if (skip) console.log('  SKIP ④隔离真接口：' + skip.slice(0, 200));

console.log('\n' + pass + ' 过 / ' + fail + ' 挂' + (skip ? '（④ SKIP）' : ''));
process.exit(fail ? 1 : 0);
