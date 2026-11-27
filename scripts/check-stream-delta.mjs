/**
 * 流式增量契约检查（2026-11-23）
 *
 * 背景：前端从「每来一块字就拉一次全量快照」改成「按 ipt 增量落账」。
 * 这条链只有三个约定，破了就退回卡顿/丢字，而且**不会报错**，只会慢和怪：
 *
 *   ① 每个 text / reasoning 帧都带 `ipt = { i, k, len }`
 *      i   = 这段字落在直播清单 items 的第几条
 *      len = 追加完之后那一条有多长
 *
 *   ② 对同一个 i，`len` 必须严格递增，且**正好**等于「上一拍 len + 这一拍的字数」
 *      （前端就是靠这个等式判「我有没有漏帧」；对不上它会退回快照，
 *       所以这条错了不会画错，但会退化成旧行为 —— 那就白改了）
 *
 *   ③ 把所有帧按 ipt 拼起来，必须**逐字等于** /api/chat/live 里 items 的正文
 *      （口径只有一份：服务端算分段，前端只负责追加）
 *
 * 用隔离实例 + 本地假模型跑（不碰正式数据、不烧真 token）。
 */
import { startIsolated } from './_test-instance.mjs';

const EXPECT = '这是本地回归模型的第一段回复。这是后续流式内容。回归回复结束。';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('  ✔ ' + m); } else { fail++; console.log('  ✘ ' + m); } };
const bad = (m, extra) => { fail++; console.log('  ✘ ' + m + (extra ? '\n      ' + String(extra).slice(0, 500) : '')); };

const inst = await startIsolated({ browser: false });
const base = inst.base;
console.log('流式增量契约检查（隔离实例 ' + base + '）');

try {
  /* ── 建会话 → 发一句话，边收边记账 ─────────────────────────── */
  const mk = await (await fetch(base + '/api/sessions/new', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '流式增量契约' }),
  })).json();
  const sid = mk?.session?.id || mk?.id;
  ok(!!sid, '建了测试会话 ' + (sid || '(失败)'));

  const res = await fetch(base + '/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sessionId: sid, message: '你好' }),
    signal: AbortSignal.timeout(60000),
  });
  ok(res.ok, 'POST /api/chat 回了 ' + res.status);

  /* 本地账本：i → 拼出来的字（完全照前端 applyLiveDelta 的规则做） */
  const model = new Map();
  let textFrames = 0, withIpt = 0, monotonic = true, iptBad = [];
  let reasoningFrames = 0;

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let k;
    while ((k = buf.indexOf('\n\n')) >= 0) {
      const raw = buf.slice(0, k);
      buf = buf.slice(k + 2);
      if (!raw.startsWith('data:')) continue;
      let ev;
      try { ev = JSON.parse(raw.slice(5).trim()); } catch { continue; }
      if (!ev || typeof ev.type !== 'string') continue;
      if (ev.type === 'reasoning') reasoningFrames++;
      if (ev.type !== 'text' && ev.type !== 'reasoning') continue;
      textFrames++;
      const p = ev.ipt;
      if (!p || !Number.isInteger(p.i) || !Number.isFinite(p.len)) { iptBad.push(ev.type + ' 帧没有 ipt: ' + JSON.stringify(ev).slice(0, 120)); continue; }
      withIpt++;
      const add = String(ev.text || '');
      const prev = model.get(p.i) || '';
      if (p.len !== prev.length + add.length) {
        monotonic = false;
        iptBad.push('i=' + p.i + ' 说 len=' + p.len + '，按上一拍算是 ' + (prev.length + add.length));
      }
      if (p.len < prev.length) monotonic = false;
      model.set(p.i, prev + add);
    }
  }

  ok(textFrames > 0, '收到了 ' + textFrames + ' 个正文/思考帧');
  ok(withIpt === textFrames, '每个正文帧都带 ipt（' + withIpt + '/' + textFrames + '）');
  ok(monotonic, 'ipt.len 与增量字数逐拍对得上（前端不会因此退回快照）');
  if (iptBad.length) bad('ipt 有 ' + iptBad.length + ' 处对不上', iptBad.slice(0, 4).join('\n      '));

  /* ── 和服务端权威清单逐字比对 ─────────────────────────────── */
  const live = await (await fetch(base + '/api/chat/live?sessionId=' + encodeURIComponent(sid))).json();
  ok(live && live.running === false, '这一轮已收尾（running=false）');
  const items = Array.isArray(live?.items) ? live.items : [];
  const textItems = items.filter((it) => it && it.k === 'text');
  const itemText = textItems.map((it) => String(it.t || '')).join('');
  /* 【2026-11-23 加·一句话不许被劈成两个气泡】
   * 只比「拼起来等于全文」是不够的：拆成两段再拼，字也一样。实测插话场景就出现过
   * 「前半截 7 字一个气泡 + 尾巴 24 字另一个气泡」，屏幕上是半句话断成两截。
   * 所以这里同时要求：正文清单里**只能有一条**。 */
  ok(textItems.length === 1, '一段连续正文只落一条清单（没被劈成两半）',
    '实际 ' + textItems.length + ' 条：' + JSON.stringify(textItems.map((x) => String(x.t || '').slice(0, 12))));
  ok(itemText === EXPECT, '清单正文 == 假模型说的那句话');
  const modelText = [...model.entries()].sort((a, b) => a[0] - b[0])
    .map(([, t]) => t).join('');
  ok(modelText === itemText, '按 ipt 拼出来的 == 权威清单（口径唯一，没有第二套账）');
  if (modelText !== itemText) {
    bad('两份正文有差异', '拼出来 ' + modelText.length + ' 字 / 清单 ' + itemText.length + ' 字\n      拼出来: ' + modelText.slice(0, 200) + '\n      清单:   ' + itemText.slice(0, 200));
  }
  ok(typeof live?.nextSince === 'number' && live.nextSince > 0, '（顺带）nextSince 游标仍然在发：' + live?.nextSince);
} catch (e) {
  bad('检查本身抛错：' + (e && e.message ? e.message : e));
} finally {
  try { await inst.stop(); } catch (e) { console.log('  ! 清理没干净：' + (e && e.message ? e.message : e)); }
}

console.log('\n结果：' + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail ? 1 : 0);
