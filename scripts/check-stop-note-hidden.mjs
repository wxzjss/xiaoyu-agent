#!/usr/bin/env node
/**
 * 【2026-12-30】手动停止注记「只给 AI 看、不上屏给主人」—— 三层钉死。
 *
 * 主人原话：电脑版手动点停止时，不要在前端渲染
 * 【（主人把这一轮停掉了，活停在这儿，没做完。）】给主人看见，仅会话 AI 可见。
 * 硬约束（#511 中断原因落盘）：这段话要照常进上下文/落盘给 AI 看（防误称
 * 「主人按了停止」甩锅），只能在渲染层不见。删它的落盘/上下文注入 = 不合格。
 *
 * 来源链（已溯源）：
 *   产生：src/server.mjs /api/stop —— 尾巴是 tool/tool_calls 时补一条
 *         { role:'assistant', content:'（主人把这一轮停掉了…）', _sysNote:true } 并 saveSession。
 *   漏点：publicSession 的 `if (!m || m.context) continue` 只挡 context；
 *         这条 _sysNote 不带 context（要进模型上下文）、又是 assistant 有正文，
 *         user 的 sysNote 透出通道在它身上没有 → 被交成普通 assistant turn 上屏。
 *   修法：publicSession 与 /api/csum-turns 各加一闸
 *         `role==='assistant' && _sysNote===true && note!==true → 整条不交前端`
 *         （盘上与上下文一字不动）；前端 archived 分支再加 sysNote 防御层。
 *
 * 本门禁三层：
 *   ① 源码判据：两道服务端闸 + 停止注记原文仍在（防有人为「藏」把落盘删掉）；
 *   ② 真行为：buildMerged 对 sysNote assistant（含 archived 形态）不上屏、
 *      普通 assistant 照常上屏（防一刀切误吞真回复）；
 *   ③ 隔离真接口（仅 qa-run-isolated 下）：真发一轮（SSE）→ /api/stop →
 *      断言 select 的 turns 看不到这句话、盘上会话文件里这句话还在。
 *      不在 isolated 环境时 SKIP 并写明，不假绿。
 *      【为什么不直写盘造工具尾】新会话直写盘会被实例后台当空壳回收删掉（实测踩过）；
 *      且新会话已进内存缓存，直写盘又撞 getSession 防抖。走真链最稳（同构
 *      check-aborted-pending-order B 层，只是不要浏览器）。
 *
 * 用法：
 *   node scripts/check-stop-note-hidden.mjs                 （①②）
 *   $env:XY_TEST_TOOL_SCRIPT='[{"name":"read_file","arguments":{"path":"AGENTS.md"}}]'; node scripts/qa-run-isolated.mjs scripts/check-stop-note-hidden.mjs  （①②③，逼模型先调工具使尾巴落在 tool 上，stop 收口条必触发）
 */
import { readFileSync as _rfs, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOTE = '（主人把这一轮停掉了，活停在这儿，没做完。）';
let pass = 0, fail = 0;
const ok = (c, n, x) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (x !== undefined ? ' :: ' + String(x).slice(0, 300) : '')); }
};

/* ── ① 源码判据 ── */
const server = _rfs(join(ROOT, 'src/server.mjs'), 'utf8');
const _noteAt = server.indexOf("content: '" + NOTE + "'");
ok(_noteAt >= 0 && /_sysNote: true/.test(server.slice(_noteAt, _noteAt + 300)),
  '停止注记原文与 _sysNote 标记仍在（落盘/上下文不许删）', 'at=' + _noteAt);
const gateCount = (server.match(/m\.role === 'assistant' && m\._sysNote === true && m\.note !== true\) continue;/g) || []).length;
ok(gateCount >= 2, '服务端两道闸在册（publicSession + /api/csum-turns）', 'count=' + gateCount);
ok(server.includes('2026-12-30') && server.includes('手动停止注记只给 AI 看'),
  'publicSession 跳过段带 2026-12-30 说明注释');

const itemsSrc = _rfs(join(ROOT, 'src-ui/items.js'), 'utf8');
ok(/turn\.role === 'assistant' && turn\.sysNote\) return out;/.test(itemsSrc),
  '前端 archived 分支有 sysNote 防御跳过');

/* ── ② 真行为：buildMerged ── */
try {
  global.window = global.window || {};
  const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
  const snap = (turns) => ({ sid: 'stop-note-test', turns, live: null, pendingUser: [], notes: [], windowStart: 0 });
  const hasNote = (r) => (r.items || []).some((x) => String(x.text || '').includes('主人把这一轮停掉了')
    || (Array.isArray(x.bubbles) && x.bubbles.some((b) => String(b).includes('主人把这一轮停掉了'))));

  const r1 = itemsMod.buildMerged(snap([
    { role: 'user', text: '帮我干一件长活', rewindId: 1 },
    { role: 'assistant', sysNote: true, text: NOTE, rewindId: 2 },
    { role: 'assistant', text: '这是她真说的话', rewindId: 3 },
  ]));
  ok(!hasNote(r1), '普通历史：sysNote assistant 不上屏');
  ok((r1.items || []).some((x) => String(x.text || '').includes('这是她真说的话')
    || (Array.isArray(x.bubbles) && x.bubbles.some((b) => String(b).includes('这是她真说的话')))),
    '普通 assistant 照常上屏（一刀切误吞检查）', JSON.stringify((r1.items || []).map((x) => x.kind)));

  const r2 = itemsMod.buildMerged(snap([
    { role: 'user', text: '存档里主人真话', archived: true, segId: 'seg-2-abcdef0123', segLocal: 0, rewindId: 9 },
    { role: 'assistant', sysNote: true, text: NOTE, archived: true, segId: 'seg-2-abcdef0123', segLocal: 1, rewindId: 10 },
  ]));
  ok(!hasNote(r2), '存档形态：sysNote assistant 不上屏');
} catch (e) {
  fail++;
  console.log('FAIL  buildMerged 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 400));
}

/* ── ③ 隔离真接口（仅 qa-run-isolated 下，真发一轮 + 点停止）── */
let browserSkip = null;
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
    body: JSON.stringify({ title: '__stop_note__', opening: false, agentIds: ['xiaoyu'] }),
  });
  const sid = created.j?.session?.id || created.j?.id;
  if (!sid) throw new Error('建会话失败: ' + created.t.slice(0, 200));
  try {
    const fsP = await import('node:fs');
    const pathP = await import('node:path');
    const dataDir = process.env.XY_TEST_DATA || process.env.MINI_AGENT_DATA || '';
    const sessFile = dataDir ? pathP.join(dataDir, '.state', 'sessions', sid + '.json') : '';
    ok(!!sessFile && existsSync(sessFile), '隔离数据目录可达（盘上断言用）', sessFile || '无 XY_TEST_DATA');
    /* 真发一轮（SSE 收事件）；不等它跑完，另路轮询 running 后点 /api/stop（真实按钮路径）。
     * 隔离实例本地回环模型是否真出工具尾不保证，故收口条可能不触发——
     * 那时改为「盘上已无注记」也算过（本层主断言是投影不上屏）；触发了才额外断言盘上保留。 */
    const MARK = '停止注记探针' + Date.now();
    const turnPromise = (async () => {
      const r = await fetch(base + '/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, message: MARK + ' 帮我把一个长任务做完，中间调几次工具' }),
      }).catch(() => null);
      if (!r || !r.body) return [];
      const events = [];
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const blocks = buf.split('\n\n');
        buf = blocks.pop() || '';
        for (const blk of blocks) {
          const line = blk.split('\n').find((x) => x.startsWith('data:'));
          if (!line) continue;
          try { events.push(JSON.parse(line.slice(5).trim())); } catch {}
        }
      }
      return events;
    })();
    let runningSeen = false;
    for (let t = 0; t < 100 && !runningSeen; t++) {
      const lr = await fetch(base + '/api/sessions/length?sessionId=' + sid).then((r) => r.json()).catch(() => null);
      runningSeen = !!(lr && lr.running);
      if (!runningSeen) await new Promise((r) => setTimeout(r, 100));
    }
    ok(runningSeen === true, '真发一轮后 running=true（停得着）');
    /* 等工具尾出现再 stop：盘上尾巴是 tool/tool_calls 时收口条才触发（/api/stop 判据）。
     * 有界轮询读盘；超时没出现就照常 stop 由硬断言判红并写明 roles，不假绿。 */
    let tailIsTool = false;
    for (let t = 0; t < 60 && !tailIsTool; t++) {
      try {
        const d = JSON.parse(fsP.readFileSync(sessFile, 'utf8'));
        const ms = Array.isArray(d.messages) ? d.messages : [];
        const last = ms[ms.length - 1];
        tailIsTool = !!(last && (last.role === 'tool' || (last.role === 'assistant' && Array.isArray(last.tool_calls) && last.tool_calls.length)));
      } catch {}
      if (!tailIsTool) await new Promise((r) => setTimeout(r, 100));
    }
    console.log('  [info] 工具尾出现=' + tailIsTool);
    const stopped = await fetch(base + '/api/stop', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid }),
    }).then((r) => r.json()).catch(() => null);
    ok(stopped && stopped.ok === true, '/api/stop 真调用成功', JSON.stringify(stopped).slice(0, 160));
    await turnPromise.catch(() => []);
    /* 等收尾落盘（最多 5s 有界轮询） */
    let onDisk = null, diskMsgs = [];
    for (let t = 0; t < 50; t++) {
      try {
        onDisk = JSON.parse(fsP.readFileSync(sessFile, 'utf8'));
        diskMsgs = Array.isArray(onDisk.messages) ? onDisk.messages : [];
        if (diskMsgs.some((m) => String((m && m.content) || '').includes(MARK.slice(0, 6)))) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const diskNote = diskMsgs.find((m) => m && String(m.content || '').includes('主人把这一轮停掉了'));
    /* 盘上保留是硬断言：没触发收口条 = 夹具没把尾巴停在 tool 上，是环境问题不是产品通过。
     * （设 XY_TEST_TOOL_SCRIPT 后主轮第一步必调工具；stop 时尾巴是 tool → 收口条落盘。） */
    ok(!!diskNote && diskNote._sysNote === true && diskNote.role === 'assistant',
      '盘上会话文件仍有停止注记且带 _sysNote（上下文保留）',
      diskNote ? JSON.stringify(diskNote).slice(0, 160) : '未找到注记，messages=' + diskMsgs.length
        + ' roles=' + diskMsgs.map((m) => m && m.role + (m.tool_calls ? '(tc)' : '')).join(','));
    /* 前端投影：select 的 turns 看不到这句话（核心验收①） */
    const sel = await api('/api/sessions/select', { method: 'POST', body: JSON.stringify({ id: sid }) });
    const turns = sel.j?.session?.turns;
    ok(Array.isArray(turns) && !turns.some((t) => String((t && t.text) || '').includes('主人把这一轮停掉了')),
      'select 投影（前端所见）看不到停止注记', JSON.stringify(turns || []).slice(0, 300));
    ok(Array.isArray(turns) && turns.some((t) => String((t && t.text) || '').includes(MARK.slice(0, 6))),
      '主人那句仍在投影里（没误删整轮）');
    /* 把真实投影 + sysNote 条喂进 buildMerged 再验前端不上屏（核心验收②的渲染层） */
    if (true) {
      global.window = global.window || {};
      const itemsMod2 = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
      const proj = (turns || []).map((t) => ({ ...t }));
      proj.push({ role: 'assistant', sysNote: true, text: NOTE, rewindId: 9999 });
      const rr = itemsMod2.buildMerged({ sid, turns: proj, live: null, pendingUser: [], notes: [], windowStart: 0 });
      ok(!(rr.items || []).some((x) => String(x.text || '').includes('主人把这一轮停掉了')
        || (Array.isArray(x.bubbles) && x.bubbles.some((b) => String(b).includes('主人把这一轮停掉了')))),
        '真实投影 + sysNote 条喂前端仍不上屏');
    }
  } finally {
    await api('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ id: sid }) }).catch(() => null);
  }
} catch (e) {
  browserSkip = e && e.message ? String(e.message) : String(e);
}
if (browserSkip) console.log('  SKIP ③隔离真接口：' + browserSkip.slice(0, 160));

console.log('\n' + pass + ' 过 / ' + fail + ' 挂' + (browserSkip ? '（③ SKIP）' : ''));
process.exit(fail ? 1 : 0);
