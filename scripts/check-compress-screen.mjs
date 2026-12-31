#!/usr/bin/env node
/**
 * 【#805 修·压缩灯】压缩屏幕提示门禁——三层钉死。
 *
 * 背景（#803 只读查证后又被 1.1.111 施工漂移推翻了一半，复核见正文）：
 *   派活时称「前端未接 compressing、csum 落 user 气泡」，实测仓库现状：
 *   1.1.92 已加 csum 折叠条（items.js csum 分支 + CsumBar + LogView 开关），
 *   1.1.111 已加 compressing 灯全链（agent.mjs 两处亮灯 + 各失败路径 compressed 灭灯 +
 *   llm 救援压 onCompressing 回调 + server.mjs 透传 + index.html 离屏/在屏两处接线 +
 *   store.setCompressing 120s 保险 + items.js compressing-hint 行）。
 *   本单真正缺口只剩离屏灭灯名单缺 rate_limited（在屏靠 endTurnQuietly 兜，离屏没有），
 *   已补并加【#805 修·压缩灯】注释。本门禁的作用是把既有接线钉死防回归，
 *   不是给已落盘的东西冒领新功。
 *
 * 三层：
 *   ① 源码判据：灯六处接线 + csum 分支位置（必须在 user 分支之前）+ 假 compress 卡过滤三处在册；
 *   ② 真行为：buildMerged 喂 csum turn → kind=csum（不是 user 气泡）、普通 user 照常上屏、
 *      compressing=true 亮提示行/false 不亮、假 compress 工具卡不上屏；
 *   ③ 隔离真接口（仅 qa-run-isolated 下）：建【测试会话】→ 盘上直写摘要消息（summary+context）
 *      + folded 存档段 → select 投影含 csum turn 且正文可见 → /api/csum-text 按段号读到原文；
 *      finally 删会话并复核不存在。自动压缩真触发受隔离本地回环模型窗口口径所限（见回执），
 *      本层钉的是「摘要上屏 + 翻原文」这条显示链的真接口面，不冒充触发了自动压缩。
 *
 * 用法：
 *   node scripts/check-compress-screen.mjs
 *   node scripts/qa-run-isolated.mjs scripts/check-compress-screen.mjs   （①②③）
 */
import { readFileSync as _rfs, existsSync as _ex } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (c, n, x) => {
  if (c) { pass++; console.log('  ok  ' + n); }
  else { fail++; console.log('FAIL  ' + n + (x !== undefined ? ' :: ' + String(x).slice(0, 300) : '')); }
};
const srcOf = (p) => _rfs(join(ROOT, p), 'utf8');

/* ── ① 源码判据 ── */
const agent = srcOf('src/agent.mjs');
const llm = srcOf('src/llm.mjs');
const server = srcOf('src/server.mjs');
const html = srcOf('public/index.html');
const items = srcOf('src-ui/items.js');
const store = srcOf('src-ui/store.js');
const logview = srcOf('src-ui/LogView.jsx');
const csumbar = srcOf('src-ui/CsumBar.jsx');

ok(/onEvent\(\{\s*type: 'compressing'/.test(agent), 'agent 主压开压前发 compressing（亮灯源头）');
ok(/type: 'compressed'/.test(agent), 'agent 各失败/熔断路径发 compressed（灭灯源头）');
ok(/onCompressing\(\)/.test(llm) && /onCompressing\(false\)/.test(llm), 'llm 救援压亮/灭灯回调成对在册');
ok(/ev\.type === 'compressing'\) send\(/.test(server) && /ev\.type === 'compressed'\) send\(/.test(server),
  'server 透传 compressing/compressed 到前端 SSE');
ok(/store\.js:151|120000/.test(store) && /setCompressing/.test(store),
  'store 120s 灭灯保险在册（store.js）');
ok((html.match(/setCompressing\(turnSession, (true|false)\)/g) || []).length >= 4,
  'index.html 在屏+离屏共 >=4 处 setCompressing 接线', 'count=' + (html.match(/setCompressing\(turnSession, (true|false)\)/g) || []).length);
ok(/ev\.type === 'rate_limited'\) _st\.setCompressing\(turnSession, false\)|rate_limited'\) _st\.setCompressing/.test(html)
  || /'rate_limited'\)\]|compressed.*rate_limited/.test(html),
  '离屏灭灯名单含 rate_limited（#805 本单补缺）');
ok(html.includes('#805') && html.includes('压缩灯'), 'index.html 带【#805 修·压缩灯】标记注释');
ok(items.includes('#805') && items.includes('压缩灯'), 'items.js 带【#805 修·压缩灯】标记注释');
ok(/snap\.compressing/.test(items) && items.includes('正在压缩上下文'),
  'items.js compressing 提示行在册（复用 1.1.111 文案口径）');
/* 【1.1.125】压缩摘要时输入框左上角改口「正在压缩摘要」（主人令） */
ok(html.includes("return '正在压缩摘要'") && /isCompressing\(_sid\)/.test(html),
  '输入框左上角：压缩中改口「正在压缩摘要」');
ok(/function _liveHintText\s*\(\)\s*\{[\s\S]{0,700}?isCompressing\(_sid\)[\s\S]{0,700}?正在发送消息/.test(html),
  '改口判断在 _liveHintText 内、排在「正在发送消息」之前');
ok((html.match(/setCompressing\(turnSession, true\)[\s\S]{0,320}_hintSetText\(_liveHintText\(\)\)/g) || []).length >= 1
  && (html.match(/setCompressing\(turnSession, false\)[\s\S]{0,320}_hintSetText\(_liveHintText\(\)\)/g) || []).length >= 1,
  '亮灯/灭灯当场刷新提示文案（不等 1 秒 tick）');

const csumAt = items.indexOf('if (turn.csum)');
const userAt = items.indexOf("if (turn.role === 'user')", csumAt >= 0 ? csumAt : 0);
ok(csumAt >= 0 && userAt > csumAt, 'csum 分支在 user 分支之前（绝不落主人气泡口）',
  'csumAt=' + csumAt + ' userAt=' + userAt);
ok(logview.includes("it.kind === 'csum'") && logview.includes('CsumBar'),
  'LogView 把 csum 交给 CsumBar 折叠条');
ok(csumbar.includes('看摘要') && csumbar.includes('看原文（存档）') && csumbar.includes('/api/csum-text'),
  'CsumBar 有看摘要 + 翻原文（存档）入口');
ok(/m\.summary === true && m\.context === true/.test(server) && /csum: true/.test(server),
  'server 摘要转 csum turn 口径在册（显示层不改后端口径）');
const fakeHits = (items.match(/String\(t\.name \|\| ''\) === 'compress'|String\(_t\.name \|\| ''\) === 'compress'|String\(it\.name \|\| ''\) === 'compress'/g) || []).length;
const fakeHtml = (html.match(/String\(ev\.name\) === 'compress'/g) || []).length;
ok(fakeHits >= 2, 'items.js 假 compress 工具卡过滤两路在册（历史+存档+直播）', 'count=' + fakeHits);
ok(fakeHtml >= 2, 'index.html 假 compress 事件过滤在册', 'count=' + fakeHtml);

/* ── ② 真行为：buildMerged ── */
try {
  global.window = global.window || {};
  const itemsMod = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
  const snap = (turns, extra = {}) => ({ sid: 'compress-screen-test', turns, live: null, pendingUser: [], notes: [], windowStart: 0, ...extra });
  const SUM = '【早期对话摘要】目标X已定（#805探针）。清单：1亮灯 2折叠条。';

  const r1 = itemsMod.buildMerged(snap([
    { role: 'user', text: '主人真话不许被吞', rewindId: 1 },
    { role: 'user', csum: true, text: SUM, seg: 'seg-1-805abc1234', hasArchive: 'seg-1-805abc1234', rewindId: 2 },
    { role: 'assistant', text: '她正常的回复', rewindId: 3 },
  ]));
  const csumItem = (r1.items || []).find((x) => x.kind === 'csum');
  ok(!!csumItem && String(csumItem.text || '').includes('目标X已定'),
    'csum turn 产出 csum 折叠条且带摘要正文（不是主人气泡）',
    JSON.stringify((r1.items || []).map((x) => x.kind)));
  ok(!(r1.items || []).some((x) => (x.kind === 'user' || x.kind === 'mate') && String(x.text || '').includes('目标X已定')),
    '摘要正文绝不出现在 user/mate 气泡里');
  ok((r1.items || []).some((x) => x.kind === 'user' && String(x.text || '').includes('主人真话不许被吞')),
    '普通主人话照常上屏（csum 分支没误吞真回复）');

  const rOn = itemsMod.buildMerged(snap([{ role: 'user', text: '在等的一句', rewindId: 1 }], { compressing: true }));
  ok((rOn.items || []).some((x) => x.key === 'compressing-hint' && String(x.text || '').includes('正在压缩上下文')),
    'compressing=true 时亮「正在压缩上下文…」提示行');
  const rOff = itemsMod.buildMerged(snap([{ role: 'user', text: '在等的一句', rewindId: 1 }], { compressing: false }));
  ok(!(rOff.items || []).some((x) => x.key === 'compressing-hint'),
    'compressing=false 时提示行熄灭');

  const rFake = itemsMod.buildMerged(snap([
    { role: 'assistant', text: '带假卡的一轮', tools: [{ name: 'compress', args: '{}', output: '' }, { name: 'read_file', args: '{}', output: '真结果', ok: true }], rewindId: 5 },
  ]));
  ok(!(rFake.items || []).some((x) => x.kind === 'tool' && x.name === 'compress')
    && (rFake.items || []).some((x) => x.kind === 'tool' && x.name === 'read_file'),
    '假 compress 工具卡不上屏、真工具卡照常（#805 与既有过滤不冲突）',
    JSON.stringify((rFake.items || []).map((x) => x.kind + ':' + (x.name || ''))));
} catch (e) {
  fail++;
  console.log('FAIL  buildMerged 行为段抛错 :: ' + String((e && e.stack) || e).slice(0, 500));
}

/* ── ③ 隔离真接口（仅 qa-run-isolated 下）── */
let skip3 = null;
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
    body: JSON.stringify({ title: '【测试会话】', opening: false, agentIds: ['xiaoyu'] }),
  });
  const sid = created.j?.session?.id || created.j?.id;
  if (!sid) throw new Error('建会话失败: ' + created.t.slice(0, 200));
  try {
    const fsP = await import('node:fs');
    const pathP = await import('node:path');
    const dataDir = process.env.XY_TEST_DATA || process.env.MINI_AGENT_DATA || '';
    const sessFile = dataDir ? pathP.join(dataDir, '.state', 'sessions', sid + '.json') : '';
    ok(!!sessFile && _ex(sessFile), '隔离数据目录可达（盘上直写摘要夹具）', sessFile || '无 XY_TEST_DATA');
    const SEG = 'seg-1-805probe' + String(Date.now()).slice(-6);
    const RAW = '主人探针原话：#805 摘要原文段。'.repeat(3);
    const d = JSON.parse(fsP.readFileSync(sessFile, 'utf8'));
    /* 先真发一轮（隔离本地回环模型）：让服务端内存与盘上都有正常一问一答，
     * 再把摘要条追加到尾巴（append 不替换，避免新会话空壳/头对判据干扰）。 */
    try {
      const _chat = await fetch(base + '/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sid, message: '（#805探针）请记住暗号 ZEBRA-805' }),
        signal: AbortSignal.timeout(90000),
      });
      if (_chat && _chat.body) {
        const _rd = _chat.body.getReader(); const _dc = new TextDecoder(); let _buf = '';
        const _dl = Date.now() + 90000;
        try {
          while (Date.now() < _dl) {
            const _rem = Math.max(1000, _dl - Date.now());
            const { value, done } = await Promise.race([
              _rd.read(),
              new Promise((_, rej) => setTimeout(() => rej(new Error('SSE 读超时')), _rem)),
            ]);
            if (done) break; _buf += _dc.decode(value, { stream: true });
          }
        } finally { try { await _rd.cancel(); } catch {} }
      }
    } catch {}
    const d2 = JSON.parse(fsP.readFileSync(sessFile, 'utf8'));
    d2.messages = [
      ...(Array.isArray(d2.messages) ? d2.messages : []),
      {
        role: 'user', context: true, summary: true,
        content: '【存档段·' + SEG + '】\n下面是程序自动生成的早期对话摘要，接着往下聊不用提它。\n【早期对话摘要】目标X已定，暗号 ZEBRA-805。',
        at: Date.now(),
      },
      { role: 'user', content: '（#805探针）摘要之后的真话', at: Date.now() + 1 },
    ];
    /* getSession 的换盘判据：mtime 要比内存 updatedAt 新出 1500ms 且消息更多才换。
     * 直写盘的 mtime (≈刚写完) 只比服务端上次落盘新几毫秒，过不了 slack 这关，
     * 故显式把 mtime 拨到未来 3s（updatedAt 字段拨回 10s 前），让盘上新版胜出。 */
    d2.updatedAt = Date.now() - 10000;
    fsP.writeFileSync(sessFile, JSON.stringify(d2), 'utf8');
    const _future = new Date(Date.now() + 3000);
    fsP.utimesSync(sessFile, _future, _future);
    const foldDir = pathP.join(dataDir, '.state', 'folded', sid);
    fsP.mkdirSync(foldDir, { recursive: true });
    fsP.writeFileSync(pathP.join(foldDir, SEG + '.txt'), RAW, 'utf8');
    let idx = [];
    try { idx = JSON.parse(fsP.readFileSync(pathP.join(foldDir, 'index.json'), 'utf8')); } catch {}
    if (!Array.isArray(idx)) idx = [];
    idx.push({ id: SEG, file: SEG + '.txt', from: 0, to: 1 });
    fsP.writeFileSync(pathP.join(foldDir, 'index.json'), JSON.stringify(idx), 'utf8');

    const sel = await api('/api/sessions/select', { method: 'POST', body: JSON.stringify({ id: sid }) });
    const turns = sel.j?.session?.turns;
    const csumTurn = (turns || []).find((t) => t && t.csum === true);
    ok(!!csumTurn && String(csumTurn.text || '').includes('ZEBRA-805'),
      'select 投影含 csum turn 且摘要正文可见（显示层真接口）',
      'turns=' + (Array.isArray(turns) ? turns.map((t) => t.role + (t.csum ? '(csum)' : '')).join(',') : 'no turns')
      + ' status=' + sel.status + ' body=' + sel.t.slice(0, 200));
    ok(!!csumTurn && !(turns || []).some((t) => !t.csum && String((t && t.text) || '').includes('早期对话摘要')),
      '摘要不以普通 turn 形态混进投影（前端不会画成主人气泡）');

    const raw = await api('/api/csum-text?sid=' + encodeURIComponent(sid) + '&seg=' + encodeURIComponent(SEG) + '&off=0&n=60000');
    ok(raw.j && raw.j.ok === true && String(raw.j.text || '').includes('ZEBRA-805') || (raw.j && raw.j.ok === true && String(raw.j.text || '').includes('#805')),
      '翻原文接口 /api/csum-text 按段号读到存档原文（翻原文路径不回归）',
      raw.j ? JSON.stringify(raw.j).slice(0, 200) : raw.t.slice(0, 200));

    /* 真行为闭环：真实投影喂进 buildMerged，仍是 csum 条 */
    global.window = global.window || {};
    const itemsMod3 = await import(pathToFileURL(join(ROOT, 'src-ui/items.js')).href);
    const rr = itemsMod3.buildMerged({ sid, turns: (turns || []).map((t) => ({ ...t })), live: null, pendingUser: [], notes: [], windowStart: 0 });
    ok((rr.items || []).some((x) => x.kind === 'csum') && !(rr.items || []).some((x) => x.kind === 'user' && String(x.text || '').includes('早期对话摘要')),
      '真实投影经 buildMerged 仍呈 csum 折叠条、非主人气泡');
  } finally {
    await api('/api/sessions/delete', { method: 'POST', body: JSON.stringify({ id: sid }) }).catch(() => null);
    const list = await api('/api/sessions').catch(() => null);
    const _sessArr = list && list.j && (Array.isArray(list.j.sessions) ? list.j.sessions : Array.isArray(list.j) ? list.j : null);
    const still = _sessArr
      ? _sessArr.some((s) => s && (s.id === sid || String(s.title || '').includes('【测试会话】')))
      : null;
    ok(still === false, '【测试会话】已删且复核不存在（先列名单再删）', 'still=' + still + ' sid=' + sid);
  }
} catch (e) {
  skip3 = e && e.message ? String(e.message) : String(e);
}
if (skip3) console.log('  SKIP ③隔离真接口：' + skip3.slice(0, 200));

console.log('\n' + pass + ' 过 / ' + fail + ' 挂' + (skip3 ? '（③ SKIP）' : ''));
process.exit(fail ? 1 : 0);
