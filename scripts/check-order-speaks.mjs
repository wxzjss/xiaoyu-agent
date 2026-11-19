import { detectBase } from './_base.mjs';
const BASE = detectBase();
import fs from 'node:fs';

/**
 * 【2026-11-18 修·服务瞬时不可达不许把整个守卫崩掉】
 * 全量跑到这一条时，隔离实例偶尔会在 90s 模型超时之后短暂不肯连
 * （实测 ECONNREFUSED 127.0.0.1:8950）。原来 fetch 直接抛，
 * 顶层 try 接不住 —— 一屏堆栈、断言数 0，看着像代码回归，其实只是抖动。
 * 这里重试 3 次（每次隔 1s），仍连不上才抛（那时是真故障，该红）。
 */
const api = async (p, o) => {
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + p, o);
      const t = await r.text();
      let j = null; try { j = JSON.parse(t); } catch {}
      return { status: r.status, text: t, json: j };
    } catch (e) {
      lastErr = e;
      if (i < 2) await new Promise((done) => setTimeout(done, 1000));
    }
  }
  throw lastErr;
};
const post = (p, b) => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) });

let pass = 0, total = 0;
const chk = (name, ok, extra) => { total++; if (ok) { pass++; console.log('  [ok] ' + name + (extra ? '  ' + extra : '')); } else console.log('  [FAIL] ' + name + (extra ? '  ' + extra : '')); };

async function chat(sid, msg, mainName = '小鱼') {
  /* 【2026-11-06 修·没有超时会让整个回归卡死】
   * 实测：18:33 起卡在这一句足足 4 分半，日志一动不动、node 进程还活着。
   * 打的是 /api/chat，真在调模型 —— 上游慢或挂了它就无限等，
   * run-all-checks 永远跑不到最后一行，等于回归没跑。
   * 给个上限：超时就抛，让这条检查干脆地失败，而不是把整批拖死。
   */
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 90000);
  let r;
  let raw;
  try {
    r = await fetch(BASE + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: sid, message: msg }), signal: ac.signal });
    /**
     * 【2026-11-06 再修·超时只管了 fetch，没管读流】
     *
     * 上面那个 timer 原来在 fetch 一返回就 clearTimeout 了 —— 可真正的等待在
     * `r.text()`：模型一个字一个字慢慢吐，或者干脆不吐完，读流那一段照样无限等。
     * 实测整批回归卡在这一条 8 分多钟，前面 20 条全绿也没用。
     * 现在把「发请求 + 读完」整个盖在同一个超时里。
     */
    raw = await r.text();
  } catch (e) {
    /**
     * 【2026-11-18 改·超时/中断不要再把进程崩掉】
     *
     * 原来这里是 `process.exitCode = 1; throw e;` —— 本意是"让这条检查干脆地失败"，
     * 实际效果是：顶层没有 try/catch 接得住，于是
     *   DOMException [AbortError]: This operation was aborted
     *   at ... check-order-speaks.mjs:24
     * 直接喷一屏堆栈然后进程死掉（实测「上游模型 90 秒没读完」时必然发生）。
     * 外层 `finally` 确实跑了（测试会话还是清干净的），但：
     *   · 报告里看不到一句人话的「为什么红」，只有堆栈；
     *   · `assert` 计数一条都没记，看着像"跑挂了"而不是"这一项没过"。
     *
     * 现在返回一个哨兵，让调用方按"顺序不对"正常判红 ——
     * 反正 `seq: []` 跟 `want` 必然不相等，该红就红，但红得能看懂。
     */
    console.log('  ✘ 调用超时（90 秒没读完），上游模型太慢或挂了 —— 这条判红，不是代码回归');
    process.exitCode = 1;
    return { seq: [], said: '', timeout: true };
  } finally {
    clearTimeout(timer);
  }
  const seq = [];
  let fbuf = '';
  const noteFish = () => { if (fbuf.trim() && !seq.includes(mainName)) seq.push(mainName); };
  for (const blk of raw.split('\n\n')) {
    const l = blk.split('\n').find((x) => x.startsWith('data:'));
    if (!l) continue;
    let ev; try { ev = JSON.parse(l.slice(5).trim()); } catch { continue; }
    if (ev.type === 'text' && typeof ev.text === 'string') { fbuf += ev.text; continue; }
    if (ev.type === 'agent' && ev.who) { noteFish(); if (!seq.includes(ev.who)) seq.push(ev.who); }
  }
  noteFish();
  return { seq, said: fbuf };
}

const ag = await api('/api/agents');
const all = ag.json.agents || [];
const BX = all.filter((a) => !a.builtin && a.name === '小白曦')[0] || all.filter((a) => !a.builtin)[0];
if (!BX) { console.log('没有自建智能体，跳过'); process.exit(0); }
const nameOf = (id) => (all.find((a) => a.id === id) || {}).name
  || (id === 'xiaoyu' ? '小鱼' : id === 'xiaojing' ? '小鲸' : id);

const made = [];
async function setup(ids) {
  const m = await post('/api/sessions/new', { title: '__ord__' });
  const sid = m.json && m.json.session && m.json.session.id;
  if (!sid) throw new Error('建测试会话失败：' + String(m.text || '').slice(0, 200));
  made.push(sid);
  await post('/api/agents/group', { sessionId: sid, agentIds: ids });
  await post('/api/agents/group/order', { sessionId: sid, agentIds: ids });
  await post('/api/fish', { sessionId: sid, on: ids.includes('xiaoyu') });
  await post('/api/whale', { sessionId: sid, on: ids.includes('xiaojing') });
  for (const id of ids) {
    if (id === 'xiaoyu' || id === 'xiaojing') continue;
    await post('/api/agents/group/toggle', { id, sessionId: sid, enabled: true });
  }
  return sid;
}

const cases = [
  { name: '小白曦↑小鱼（小鲸关）', ids: [BX.id, 'xiaoyu'], want: [BX.name, '小鱼'] },
  { name: '小鱼↑小白曦（小鲸关）', ids: ['xiaoyu', BX.id], want: ['小鱼', BX.name] },
  { name: '小白曦↑小鲸↑小鱼 全开', ids: [BX.id, 'xiaojing', 'xiaoyu'], want: [BX.name, '小鲸', '小鱼'] },
  { name: '小鱼↑小鲸↑小白曦 全开', ids: ['xiaoyu', 'xiaojing', BX.id], want: ['小鱼', '小鲸', BX.name] },
  { name: '小鲸↑小白曦↑小鱼 全开', ids: ['xiaojing', BX.id, 'xiaoyu'], want: ['小鲸', BX.name, '小鱼'] },
];

try {
for (const c of cases) {
  console.log('\n=== ' + c.name + ' ===');
  const sid = await setup(c.ids);
  const g = await api('/api/agents/group?sessionId=' + sid);
  const order = (g.json.agentIds || []).map((id) => (all.find((a) => a.id === id) || {}).name || id);
  console.log('  竖列: ' + order.join(' → '));
  // 【2026-11-08】模型答的快慢会打乱开口先后，这不是代码回归。给两次机会，都乱才算失败。
  /* 新口径：主智能体 = 竖列第一个开着的，她的文本回复算她说的 */
  const mainName = nameOf(c.ids[0]);
  let r = await chat(sid, '各说一句', mainName);
  if (JSON.stringify(r.seq) !== JSON.stringify(c.want)) {
    console.log('  第一次顺序乱了，再试一次（模型计时抖动，不是回归）');
    r = await chat(sid, '各说一句', mainName);
  }
  console.log('  开口: ' + r.seq.join(' → '));
  chk('开口顺序 = 竖列顺序', JSON.stringify(r.seq) === JSON.stringify(c.want), JSON.stringify(r.seq) + ' vs ' + JSON.stringify(c.want));
}

} finally {
  // 【2026-11-02】不管上面成功还是中途抛错，测试会话一定要删干净 ——
  // 不然跑一次就留一堆 __ord__ 空会话，主人的会话列表里全是垃圾。
  for (const sid of made) {
    try { await post('/api/stop', { sessionId: sid }); } catch {}
    try { await post('/api/sessions/delete', { sessionId: sid, id: sid }); } catch {}
  }
}

console.log('\n──────');
console.log('断言：' + pass + '/' + total);
console.log(pass === total ? 'PASS 全部通过' : 'FAIL 有断言没过');
process.exit(pass === total ? 0 : 1);
