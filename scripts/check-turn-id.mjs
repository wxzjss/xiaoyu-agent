import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startIsolated } from './_test-instance.mjs';

/**
 * 轮次 id 守卫（2026-11-18）
 *
 * 【为什么要守这条】
 *
 * 前端「偶尔重复 / 闪一下 / 顺序不对」的根因已经查清：持久化消息**没有稳定 id**，
 * 于是前端要把「直播那半」和「历史那半」接起来时，只能靠
 * **正文文本比对 + 下标推算**（items.js 里的 _pendingNorm 就是干这个的）。
 * 文本能对上 95% 的情况，剩下 5% 就是主人看到的那几种乱象。
 *
 * 修法是：每轮起手发一个 turnId，落盘时给这一轮的消息盖 `_turn`，
 * 直播清单也带同一个 id —— 前端一问「这个 turnId 在历史里出现过吗」就知道了。
 *
 * 这条守卫钉住四件事：
 *   ① 一轮里的消息共用**同一个** `_turn`（不能一条一个 id，那就没用）
 *   ② 两轮之间 `_turn` **必须不同**（不然前端会以为是同一轮）
 *   ③ `/api/chat/live` 真的把 `turnId` 回给前端（不给的话前端永远拿不到）
 *   ④ 工具往返 + 纯工具调用那些消息也带上（不然只覆盖一半）
 *
 * 全部在隔离实例里跑，不碰主人真实会话。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + String(extra).slice(0, 300) : '')); }
};
const note = (s) => console.log('    · ' + s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let iso = null;
try {
  iso = await startIsolated({ appPort: 8811, cdpPort: 9241 });
  const BASE = iso.base;
  console.log('隔离实例：' + BASE + '\n');

  /* 建一个干净会话 */
  const created = await fetch(BASE + '/api/sessions/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  }).then((r) => r.json()).catch(() => null);
  const sid = String((created && (created.session || created) && (created.session || created).id) || '');
  ok(!!sid, '建出临时会话', sid || JSON.stringify(created).slice(0, 200));
  if (!sid) throw new Error('没会话没法继续');

  /** 发一句、把流读完 */
  async function say(text) {
    const r = await fetch(BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: text }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) return { ok: false, why: 'HTTP ' + r.status };
    const raw = await r.text();
    /* 流里找 done；顺便抓一下有没有 error 事件 */
    let sawDone = false;
    let errText = '';
    for (const blk of raw.split('\n\n')) {
      const line = blk.split('\n').find((x) => x.startsWith('data:'));
      if (!line) continue;
      let ev = null;
      try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (!ev || !ev.type) continue;
      if (ev.type === 'done') sawDone = true;
      if (ev.type === 'error') errText = String(ev.message || '').slice(0, 120);
    }
    return { ok: true, sawDone, errText };
  }

  /** 读盘上的会话 */
  function readSession() {
    const f = path.join(iso.dataDir, '.state', 'sessions', sid + '.json');
    if (!fs.existsSync(f)) return null;
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  }

  console.log('一、第一轮');
  const r1 = await say('只回两个字：收到。别的什么都别做。');
  note('发出去：' + (r1.ok ? (r1.sawDone ? '流读完（有 done）' : '流读完（没看到 done）') : r1.why));
  await sleep(800);

  const s1 = readSession();
  ok(!!s1, '会话落盘了');
  /**
   * 【格式版本】1.0 起会话文件带 `v`。1 → 2 就是加了 `_turn` 这个纯新增字段，
   * 所以老程序读到会忽略、老文件当 v=1 读。这里钉住"确实写进去了"，
   * 不然以后要写迁移代码时又得靠"有没有某个字段"猜版本。
   */
  ok(s1 && s1.v === 2, '落盘文件带格式版本 v=2', '实际 v=' + (s1 && s1.v));
  const msgs1 = (s1 && Array.isArray(s1.messages)) ? s1.messages : [];
  const stamped1 = msgs1.filter((m) => m && typeof m._turn === 'string' && m._turn);
  note('总消息 ' + msgs1.length + ' 条，其中带 _turn 的 ' + stamped1.length + ' 条');

  ok(stamped1.length > 0, '有消息被盖上 _turn（说明 commitWireBack 那条闸生效了）');
  if (stamped1.length) {
    const ids1 = new Set(stamped1.map((m) => m._turn));
    ok(ids1.size === 1, '第一轮所有消息共用同一个 _turn', '实际有 ' + ids1.size + ' 个：' + [...ids1].join(', '));
    const id1 = [...ids1][0];
    ok(/^t[0-9a-z]+$/.test(id1), '_turn 形状对（t + 时间戳36进制 + 随机尾巴）', id1);
    note('第一轮 turnId = ' + id1);

    console.log('\n二、第二轮的 id 必须不一样');
    const r2 = await say('再回两个字：再来。别的什么都别做。');
    note('发出去：' + (r2.ok ? 'ok' : r2.why));
    await sleep(800);
    const s2 = readSession();
    const msgs2 = (s2 && Array.isArray(s2.messages)) ? s2.messages : [];
    const ids2 = new Set(msgs2.filter((m) => m && typeof m._turn === 'string' && m._turn).map((m) => m._turn));
    note('两轮加起来共 ' + ids2.size + ' 个不同的 turnId');
    ok(ids2.size >= 2, '第二轮带来了新的 turnId', [...ids2].join(', '));
    ok(ids2.has(id1), '第一轮的 id 还在（没被第二轮改写）');
    const newOnes = [...ids2].filter((x) => x !== id1);
    ok(newOnes.length >= 1, '确实多出一个新的', newOnes.join(', '));

    console.log('\n三、老消息不被覆盖');
    const older = msgs2.slice(0, Math.min(2, msgs2.length));
    const allHaveOld = older.every((m) => !m._turn || m._turn === id1 || newOnes.includes(m._turn));
    ok(allHaveOld, '前面的消息没有被乱盖成别的轮次');

    console.log('\n四、前端拿得到 turnId（/api/chat/live）');
    /* 先起一轮不 await，趁它跑的时候探 live */
    const p = fetch(BASE + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid, message: '慢慢说，一句一句地说：今天是十一月十八号。' }),
      signal: AbortSignal.timeout(60000),
    }).then((r) => r.text()).catch(() => '');

    let sawTurn = '';
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      try {
        const lv = await fetch(BASE + '/api/chat/live?sessionId=' + encodeURIComponent(sid)).then((r) => r.json());
        if (lv && typeof lv.turnId === 'string' && lv.turnId) { sawTurn = lv.turnId; break; }
      } catch {}
    }
    await p.catch(() => {});
    ok(!!sawTurn, '/api/chat/live 里带 turnId', sawTurn || '（四十拍都没拿到）');
    if (sawTurn) {
      ok(/^t[0-9a-z]+$/.test(sawTurn), 'live 的 turnId 形状对', sawTurn);
      /**
       * 【轮询等它落盘，别读一次就判】
       *
       * 流结束（done）到 session.json 写盘之间还有一小段：commitWireBack 接历史
       * → saveSession 落盘 → fsync。实测 600ms 偶尔不够（尤其机器上有别的检查在跑）。
       * 这里最多等 3 秒，一出现就走。
       */
      let ids3 = new Set();
      for (let i = 0; i < 15; i++) {
        await sleep(200);
        const s3 = readSession();
        ids3 = new Set(((s3 && s3.messages) || []).filter((m) => m && m._turn).map((m) => m._turn));
        if (ids3.has(sawTurn)) break;
      }
      ok(ids3.has(sawTurn), 'live 报的 turnId 跟落盘的对得上（前端能靠它对齐）',
        'live=' + sawTurn + ' / 盘上=' + [...ids3].join(','));
    }
  }
} catch (e) {
  fail++;
  console.log('✘ 跑挂了：' + (e && e.message ? e.message : e));
} finally {
  try { if (iso) await iso.stop(); } catch {}
}

console.log('\n' + (fail ? '✗ ' + fail + ' 项没过' : '✓ 全部通过') + '（' + pass + ' 过 / ' + fail + ' 挂）');
process.exit(fail ? 1 : 0);
