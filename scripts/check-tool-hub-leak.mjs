/**
 * 【工具卡会不会跑到柜子外面】—— 2026-11-09 换框架后重写
 *
 * 主人 2026-11-01：「不要一出工具就套柜子」；后来又报过「展开柜子一堆散卡漏在外面」。
 * 旧实现为此装了一个 MutationObserver 自愈守卫（`installToolLeakGuard`），
 * 专门把「漏在 #log 外面的散卡」搬回柜子里 —— 因为手写 DOM 会漏。
 *
 * ══ 换 React 之后这条为什么还留着、但换个验法 ══
 * 柜子不再「搬节点」，而是**从数据折出来**：`LogView.jsx` 的 `toRows()` 把
 * 连续的 tool / **think**（2026-11-11 起，思考链也折进柜子）收成一个 `{type:'group'}` 行，
 * 再交给 `ToolGroup` 画。
 * 也就是说「散卡漏在外面」「柜套柜」在结构上不可能发生 —— 这是要验的**行为**，
 * 而不是「守卫函数还在不在」（守卫已经不需要了）。
 *
 * 所以现在验：
 *   ① 源码：只有一个「折行」的地方（toRows），柜子由它产生；
 *   ② 真机：连续 N 张工具 → 恰好 1 个柜子、柜外 0 张散卡、无柜套柜、无空柜；
 *           单张 → 1 张卡 0 个柜子；中间隔一段话 → 分开成两组。
 */
import fs from 'node:fs';
import { makeChecker, ensureLogStore } from './_harness_util.mjs';
import { readUISource } from './_ui-src.mjs';

const t = makeChecker('ui / 工具卡不漏在外面');
const ui = readUISource();
const logView = fs.readFileSync('src-ui/LogView.jsx', 'utf8');
const toolCard = fs.readFileSync('src-ui/ToolCard.jsx', 'utf8');
const html = fs.readFileSync('public/index.html', 'utf8');
const agentSrc = fs.readFileSync('src/agent.mjs', 'utf8');
const serverSrc = fs.readFileSync('src/server.mjs', 'utf8');

/* ── 源码：柜子只由「折行」产生 ─────────────────────────────────── */
t.ok('LogView 里有唯一的分组逻辑 toRows', /function toRows\(items\)/.test(logView));
/* 【2026-11-27 改回·思考链放回柜子里】
 *
 * 主人原话：「把思考链消息改回柜子里」。
 *
 * 11-28 那版断言的是反向口径（「柜子只收 tool，think 不参与」）。现在整条翻转：
 *   · think 和 tool **一起**收进柜子（一段活 = 一个柜子）；
 *   · 但不许按 think 的 turn 标签切柜子（11-16 那个报障的成因）。
 * 判据盯两件事：入口条件是 `tool || think`，且**没有**「think 单独收口成行」那一支。
 */
t.ok('柜子把 tool 和 think 一起收（思考折在柜子里）',
  /if \(it\.kind === 'tool' \|\| it\.kind === 'think'\)/.test(logView));
t.ok('不再有「遇到 think 就收口、自己单独成行」那一支（思考链回到柜子里）',
  !/if \(it\.kind === 'think'\) \{\s*\n\s*run = null;/.test(logView)
  && !/2026-11-28 主人钦点·思考链出柜/.test(logView));
t.ok('柜子组件 ToolGroup 在（单卡直挂 / 只有思考时直画思考块）',
  /tools\.length === 1 && !thinks\.length\) return <ToolCard it=\{tools\[0\]\} \/>/.test(toolCard)
  && /if \(!tools\.length\)/.test(toolCard)
  && /className="toolhub"/.test(toolCard));
t.ok('柜子内容区套了 .hubBody（限高 + 内部滚动靠它）',
  /className="hubBody"/.test(toolCard) && /details\.toolhub > \.hubBody/.test(ui));
/* 【2026-11-11 加·一段活不许跨消息】
 * 历史里一条 turn 的数据顺序是「思考 → 她的正文 → 工具」，于是上一轮的工具和
 * 下一轮的思考在清单里是**相邻**的。光按相邻分组会把两条消息塞进一个柜子
 * （实测：柜子里装着「上一轮的工具 + 下一轮的思考」）。key 里带着轮次
 * （items.js：历史 t-<轮次>、直播 l-<下标>），分组要拿它当边界。 */
t.ok('分组仍认得「轮次」标签（turnTagOf 读 key 里的 t-<n> / l-<n>）',
  /function turnTagOf\(it\)/.test(logView) && /\^\(t-\\d\+\)\(\?:-\|\$\)/.test(logView)
  && /tag, items: \[it\]/.test(logView));
/* 【2026-11-27 改回·思考并进柜子，靠的是 toRows 的入口条件，不是 hoistTurnThinks】
 *
 * 这段原来盯着 `hoistTurnThinks`（把「只有思考」的行并进同一轮工具柜）。
 * 实测那个函数**一直是空转的**：它只认 `t-<n>` 历史标签，而历史那条路
 * （turnToItems）从来不产出独立 think 条目 —— 思考挂在 assistant 的 reasoning 上，
 * 由气泡自己画；独立 think 只有直播那条路才有、key 是 `l-<n>`，第一道闸就被挡掉。
 * 所以它删掉/留着都不影响屏幕，真正决定形态的是 toRows 里
 * `if (it.kind === 'tool' || it.kind === 'think')` 那一个入口条件（上面第一条已断言）。
 *
 * 这里改成守真正的不变量：**不许按 think 的 turn 标签切柜子**。
 * 11-16 那个报障（「工具调用没在同一个柜子里，被思考链隔开了」）就是栽在这 ——
 * 按圈存思考后每圈带新 turn 标签，一换标签就切出一个新柜子，一柜一张卡。
 */
{
  /* 反证：真源码里 thinker 确实还进得去柜子（不然上面那条是空转） */
  const rowFn = logView.slice(logView.indexOf('function toRows(items)'));
  const body = rowFn.slice(0, rowFn.indexOf('\n}'));
  t.ok('toRows 里 think 和 tool 是同一个入口条件（都在柜子那支里）',
    /if \(it\.kind === 'tool' \|\| it\.kind === 'think'\)/.test(body),
    /if \(it\.kind === 'tool' \|\| it\.kind === 'think'\)/.test(body) ? '' : 'think 又被拿出柜子了');
  /* 关键回归守卫：不许出现「think 换标签就 run = null」那种切法 */
  const okNoSplit = !/if \(run && it\.kind === 'think' && tag && run\.tag && tag !== run\.tag\) run = null;/.test(body);
  t.ok('不按 think 的 turn 标签切柜子（11-16 那个报障不许回来）', okNoSplit,
    okNoSplit ? '' : '按 think 的 turn 标签切柜子又回来了 → 一柜一张卡');
}
/* 【2026-11-27 改回·单卡恢复直挂裸卡】
 *
 * 11-28 为了配合出柜曾要求「单卡也成柜」（切分后 60.4% 的柜只有 1 张卡）。
 * 思考收回柜子后切分不再发生，单卡套大壳只剩坏处，恢复老规矩。
 *
 * 【注意·必须先剥注释】ToolCard.jsx 里那段说明**原文引用了这一行**
 * （「原来这里是 `if (tools.length === 1 ...)`」），
 * 直接在整份源码上 grep 会把注释判成真代码（第 17 条规矩的老坑）。
 */
{
  const noCmt = toolCard
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  const hasOldRule = /tools\.length === 1 && !thinks\.length\)\s*return\s*<ToolCard/.test(noCmt);
  t.ok('单卡直挂裸卡（一柜一卡的壳子不许回来）', hasOldRule,
    hasOldRule ? '' : '单卡又被套上柜门了 → 满屏空柜');
  /* 空集反证：真源码里得确实还有「单卡」这件事要处理（不然上面那条是空转） */
  t.ok('确认 ToolGroup 里仍然按 tools.length 分派（不是把整段删了）',
    /tools\.length/.test(noCmt) && /className="toolhub"/.test(noCmt));
}
/* 【2026-11-27 改回·思考块回到柜子里，柜内那条宽度覆盖重新变成必须】
 *
 * 思考块收在柜子里时，历史的 `.thinkPast` 固定 92%/820px 会在柜内窄一截，
 * 所以必须有 `#log .hubBody details.think.thinkPast { max-width: 100% }` 这一条兜着。
 * （11-28 出柜时这条被判「用不上」，现在收回来它又是必须的 —— 别跟着删。）
 */
{
  const okW = /#log \.hubBody details\.think\.thinkPast \{[^}]*max-width:\s*100%/.test(html);
  t.ok('柜内的历史思考块铺满柜宽（.hubBody 里 thinkPast 覆盖成 100%）', okW,
    okW ? '' : '思考块回到柜子里了，柜内那条 max-width:100% 的覆盖必须还在');
}
t.ok('每一圈把自己的思考挂在自己那条 assistant 上（_reasoning 按圈落盘）',
  /assistantMsg\._reasoning\s*=/.test(agentSrc));
t.ok('收尾不再用整轮合并版盖掉按圈存的思考',
  /_hasPerRound/.test(serverSrc) && /if \(target && !_hasPerRound\)/.test(serverSrc));
/* 【2026-11-11 加·hooks 必须无条件挂在形态分派之前】
 * ToolGroup 有三种形态（全是思考 / 单卡 / 柜子），直播是一帧一帧长的：
 * 「只有思考」那一帧走 early return 一个 hook 都不挂，「思考 + 刚到的工具」那一帧
 * 又要挂 4 个 —— React 当场抛「Rendered more hooks than during the previous render」，
 * 这一整行被 RowBoundary 换成「⚠ 这一条渲染出错了」。真机探针踩到过。
 * 断言的是顺序：useOpen / useRunTicker 都得排在第一个形态 return 前面。 */
{
  /* 【2026-11-26 修·钉字面量把「提取变量」这种等价重构判成回归】
   * 原来钉 `useOpen('hub-' + (list[0] ? ...` 整串字面量。2026-11-25 有人把柜门 key
   * 提成 `const _hubKey = 'hub-' + (...)` 再传进去 —— **语义一模一样**，却被判红。
   * 断言该盯的是「谁排在谁前面」，不是一个变量被拆成了两行。
   * 所以：只要求 useOpen 调用、ticker 调用、形态分派三处的**先后顺序**成立，
   * 不要求它们各自长什么样。 */
  const iUseOpen = toolCard.search(/const \[open, onToggle\] = useOpen\(/);
  const iTicker = toolCard.search(/const tick = useRunTicker\(/);
  const iDispatch = toolCard.search(/if \(!tools\.length\)/);
  t.ok('hooks 全挂在形态分派之前（直播里「思考先到、工具后到」不会炸）',
    iUseOpen >= 0 && iTicker > iUseOpen && iDispatch > iTicker,
    'useOpen@' + iUseOpen + ' ticker@' + iTicker + ' 分派@' + iDispatch);
}
/* 【2026-11-12 加·柜门默认收起】主人钦定过两次（9e75bdf / 24495e4 都还原过），
 * 并行会话两次把它冲回 true。这里钉死：柜门的 useOpen 默认必须是 false（收起）。
 *
 * 【2026-11-26 修·同一条假红】不再要求「'hub-' 字面量直接写在调用里」，
 * 取 useOpen(...) 括号里**最后那个参数**判真假即可 —— 不管 key 是字面量、
 * 拼出来的、还是先存进 _hubKey 变量，默认值必须是 false 就是不变的那件事。 */
{
  /* 【注意·必须限定在 ToolGroup 里找】
   * ToolCard 里也有一句 `useOpen(it.key, false)`（单张卡的开合），
   * 不限定范围就抓到它 —— 那也是 false，但**不是柜门**，等于断了个寂寞。 */
  const gi = toolCard.search(/export function ToolGroup\(/);
  const groupBody = gi >= 0 ? toolCard.slice(gi) : '';
  const m = groupBody.match(/const \[open, onToggle\] = useOpen\(([^;]*?)\);/s);
  const args = m ? m[1] : '';
  const lastArg = args.includes(',') ? args.slice(args.lastIndexOf(',') + 1).trim() : '';
  t.ok('柜门默认收起（useOpen 第二参必须是 false，主人钦定过两次）',
    Boolean(args) && lastArg === 'false',
    'ToolGroup 里的 useOpen 参数：' + (args ? args.replace(/\s+/g, ' ').trim() : '（没找到）'));
}
/* 【别死抠「函数还在不在」】那台「搬节点自愈守卫」还留着定义（死代码，无害），
 * 但**没有任何调用点** —— 也就是它根本没装。断言「没装」而不是「不存在」，
 * 这样将来谁把死代码删干净了也不会误报。 */
{
  const calls = (ui.match(/installToolLeakGuard\s*\(\)/g) || []).length;
  const defs = (ui.match(/function\s+installToolLeakGuard\s*\(/g) || []).length;
  t.ok('旧的「搬节点自愈守卫」没有装（React 下不需要）', calls === 0 || calls === defs,
    '定义 ' + defs + ' 处 / 调用 ' + calls + ' 处');
}

/* ── 真机 ───────────────────────────────────────────────────────── */
let cdp = null;
if (!process.env.XY_CDP_PORT) {
  console.log('\n真机格：SKIP（没有 XY_CDP_PORT，不是隔离实例；源码断言已过）');
} else {
  try { const { connect } = await import('./_cdp-connect.mjs'); cdp = await connect({ port: Number(process.env.XY_CDP_PORT), match: process.env.BASE || '127.0.0.1' }); } catch (e) { cdp = null; }
  if (!cdp) console.log('\n真机格：SKIP（连不上隔离实例的调试端口）');
}

if (cdp) {
  if (!(await ensureLogStore(cdp))) { console.log("  store 没就绪 —— 真机格跳过"); t.done(); process.exit(0); }

  /* ① 连续 3 张工具 → 1 个柜子，柜外 0 张散卡 */
  const r1 = await cdp.eval(`
    const sid = window.sessionId;
    try { window.__logStore.setHistory(sid, []); } catch (e) {}
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'tool', id: 'a', name: 'run_command', args: '{}', status: 'ok', output: '' },
      { k: 'tool', id: 'b', name: 'read_file', args: '{}', status: 'ok', output: '' },
      { k: 'tool', id: 'c', name: 'list_dir', args: '{}', status: 'ok', output: '' },
    ]});
    const lg = document.getElementById('log');
    let tries = 0;
    while (tries++ < 20 && !lg.querySelector('details.toolhub')) { await new Promise(function(r){ setTimeout(r, 150); }); }
    const out = {
      hubs: lg.querySelectorAll('details.toolhub').length,
      looseTool: lg.querySelectorAll(':scope > details.tool').length,
      nestedHub: lg.querySelectorAll('details.toolhub details.toolhub').length,
      emptyHubs: [].slice.call(lg.querySelectorAll('details.toolhub')).filter(function(h){ return !h.querySelector('details.tool'); }).length,
      cardsInside: [].slice.call(lg.querySelectorAll('details.toolhub')).map(function(h){ return h.querySelectorAll('details.tool').length; }),
    };
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return out;
  `);
  t.ok('真机：连续 3 张 → 恰好 1 个柜子', r1 && r1.hubs === 1, JSON.stringify(r1));
  t.ok('真机：柜外一张散卡都没有', r1 && r1.looseTool === 0, JSON.stringify(r1));
  t.ok('真机：柜子里有 3 张卡', r1 && r1.cardsInside[0] === 3, JSON.stringify(r1));
  t.ok('真机：没有柜套柜', r1 && r1.nestedHub === 0, JSON.stringify(r1));
  t.ok('真机：没有空柜子', r1 && r1.emptyHubs === 0, JSON.stringify(r1));

  /* ② 单张 → 1 张卡、0 个柜子（不套柜） */
  const r2 = await cdp.eval(`
    const sid = window.sessionId;
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'tool', id: 'z', name: 'run_command', args: '{}', status: 'ok', output: '' },
    ]});
    const lg = document.getElementById('log');
    let tries = 0;
    while (tries++ < 20 && !lg.querySelector('details.tool')) { await new Promise(function(r){ setTimeout(r, 150); }); }
    const out = { tools: lg.querySelectorAll('details.tool').length, hubs: lg.querySelectorAll('details.toolhub').length };
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return out;
  `);
  t.ok('真机：单张工具不套柜子（1 张卡 0 个柜）', r2 && r2.tools === 1 && r2.hubs === 0, JSON.stringify(r2));

  /* ③ 中间隔一段话 → 分成两组，各 1 张 */
  const r3 = await cdp.eval(`
    const sid = window.sessionId;
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'tool', id: 'p', name: 'run_command', args: '{}', status: 'ok', output: '' },
      { k: 'text', t: '中间说一句' },
      { k: 'tool', id: 'q', name: 'read_file', args: '{}', status: 'ok', output: '' },
    ]});
    const lg = document.getElementById('log');
    let tries = 0;
    while (tries++ < 20 && lg.querySelectorAll('details.tool').length < 2) { await new Promise(function(r){ setTimeout(r, 150); }); }
    const out = {
      tools: lg.querySelectorAll('details.tool').length,
      hubs: lg.querySelectorAll('details.toolhub').length,
      order: [].slice.call(lg.children).map(function(el){ return el.className || el.tagName; }).join('|'),
    };
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return out;
  `);
  t.ok('真机：隔一句话就是两组（2 张卡 / 0 个柜）', r3 && r3.tools === 2 && r3.hubs === 0, JSON.stringify(r3));
  t.ok('真机：顺序是「卡 → 话 → 卡」（没被搬乱）', r3 && /details|tool/.test(r3.order) && r3.order.indexOf('assistant') > -1, r3 && r3.order);

  /* ④ 【2026-11-27 改回·思考链折在柜子里，一段活一个柜子】
   *
   * 主人原话：「把思考链消息改回柜子里」（撤销 11-28 的出柜口径）。
   *
   * 喂进去的是「思考 → 工具 → 思考 → 工具 → 正文」，
   * 期望屏幕上按这个顺序出现：**一个柜子（里面装着 2 段思考 + 2 张工具卡）→ 正文**。
   * 也就是 1 个柜子、柜内 2 段思考、柜外 0 个游离思考块、柜外 0 张裸卡。
   *
   * 另外仍然逐步喂两帧（先只有思考、再添工具）——
   * 「只有思考」那一帧 ToolGroup 走 early return，hooks 顺序搞错就当场崩成报错行。
   */
  const r4 = await cdp.eval(`
    const sid = window.sessionId;
    const lg = document.getElementById('log');
    const wait = async (n) => { let i = 0; while (i++ < 20 && lg.querySelectorAll('details.tool').length < n) { await new Promise(function(r){ setTimeout(r, 150); }); } };
    window.__logStore.setHistory(sid, []);
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'think', t: '第一段思考：先看看文件在不在' },
    ]});
    await new Promise(function(r){ setTimeout(r, 400); });
    const mid = { hubs: lg.querySelectorAll('details.toolhub').length, think: lg.querySelectorAll('details.think').length, errs: lg.querySelectorAll('.sysnote').length };
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'think', t: '第一段思考：先看看文件在不在' },
      { k: 'tool', id: 'g1', name: 'run_command', args: '{}', status: 'ok', output: '' },
      { k: 'think', t: '第二段思考：看完再跑一次命令' },
      { k: 'tool', id: 'g2', name: 'read_file', args: '{}', status: 'ok', output: '' },
      { k: 'text', t: '都干完了，汇报一句。' },
    ]});
    await wait(2);
    await new Promise(function(r){ setTimeout(r, 400); });
    const out = {
      mid: mid,
      hubs: lg.querySelectorAll('details.toolhub').length,
      hubThink: lg.querySelectorAll('details.toolhub details.think').length,
      hubTool: lg.querySelectorAll('details.toolhub details.tool').length,
      looseThink: lg.querySelectorAll(':scope > details.think').length,
      looseTool: lg.querySelectorAll(':scope > details.tool').length,
      /* 屏幕上的实际顺序（把 #log 直属子元素按种类拼起来） */
      order: [].slice.call(lg.children).filter(function(el){
        return el.querySelector && (el.matches('details.toolhub') || el.matches('details.think') || el.className.indexOf('msg') >= 0);
      }).map(function(el){
        if (el.matches('details.think')) return 'think';
        if (el.matches('details.toolhub')) return 'hub';
        return 'text';
      }).join(','),
      rowErrors: lg.querySelectorAll('.sysnote').length,
    };
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return out;
  `);
  t.ok('真机：思考+工具交替的一段活 → 恰好 1 个柜子（思考折在柜子里）',
    r4 && r4.hubs === 1, JSON.stringify(r4 && { hubs: r4.hubs, order: r4.order }));
  t.ok('真机：柜子里装着 2 段思考（思考不再被留在柜子外面）',
    r4 && r4.hubThink === 2, JSON.stringify(r4 && { hubThink: r4.hubThink }));
  t.ok('真机：柜子里 2 张工具卡',
    r4 && r4.hubTool === 2, JSON.stringify(r4 && { hubTool: r4.hubTool }));
  t.ok('真机：柜外 0 个游离思考块 / 0 张散卡',
    r4 && r4.looseThink === 0 && r4.looseTool === 0,
    JSON.stringify(r4 && { t: r4.looseThink, l: r4.looseTool }));
  t.ok('真机：顺序是「柜子（装着思考+工具）→ 正文」',
    r4 && r4.order === 'hub,text', r4 && r4.order);
  /* 【2026-11-28 加·「先攒着」不许变成「攒着攒着没了」】
   *
   * 上面那条改成「不炸」之后，真正的危害就没东西管了：攒着的思考要是在
   * 「后面一直不来工具/正文」的空转里被丢掉，屏幕上会一个字都不剩，
   * 而「不炸」照样绿。所以单开一条。
   *
   * **必须保持 running:true**：running:false 且没有 awaitingHistory 时，
   * showLive 为假、直播整段不画（那一刻该由历史接管）——
   * 拿收尾帧喂它，测的是「历史接管」，不是「思考丢没丢」。
   * 真实场景是「她想了一下、清单走完了但这一轮还开着」。
   */
  const r4b = await cdp.eval(`
    const sid = window.sessionId;
    const lg = document.getElementById('log');
    window.__logStore.setHistory(sid, []);
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: [
      { k: 'think', t: '这段思考之后什么也没来' },
    ]});
    await new Promise(function(r){ setTimeout(r, 600); });
    const n = lg.querySelectorAll('details.think').length;
    const errs = lg.querySelectorAll('.sysnote').length;
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return { think: n, errs: errs };
  `);
  t.ok('真机：只有思考、后面什么都没来 → 那段思考也不许丢',
    r4b && r4b.think >= 1 && r4b.errs === 0, JSON.stringify(r4b));
  t.ok('真机：先只到思考那一帧不炸（0 个柜子、0 行报错）',
    /* 【2026-11-28 修·这条断言原来要求「1 个思考块」，已经不成立，而且是我自己的证据链推翻的】
     *
     * 这条门禁以前一直是绿的 —— 但那是**假绿**：仓库里的 log.bundle.js 停在旧版本，
     * liveToItems 还是「收到 think 就直接 push」。7204977 把源码改成了
     * 「think 先攒着，等正文来了挂上去；中间先来工具才补出去」，
     * **那次提交只改了 src-ui/items.js，没有重新 build**，所以 bundle 落后于源码，
     * 门禁跑的是旧行为，一路绿到今天。
     *
     * 我这次 build 把源码打进去，真实行为才露出来：只有 think、后面什么都没有的一帧，
     * 屏幕上**一个块都不画**（攒着等下文）。这是既定设计，不是崩：
     * errs 仍然是 0，50 帧之后添上工具，思考照常出现在柜子里（下面两条断言在管）。
     *
     * 所以这条断言的契约改成「不炸」——「只有思考」那一帧的要求本来就是这个
     * （ToolGroup 走 early return 时 hooks 顺序搞错才会崩）。把「必须有 1 个块」
     * 写进断言，等于要求一个设计上不存在的中间态。 */
    r4 && r4.mid && r4.mid.hubs === 0 && r4.mid.errs === 0, JSON.stringify(r4 && r4.mid));

  /* ⑤ 【2026-11-11 加·主人第二问】柜子的框也要限高，超出的在框里滚 */
  const r5 = await cdp.eval(`
    const sid = window.sessionId;
    const lg = document.getElementById('log');
    const items = [];
    for (let i = 1; i <= 12; i++) items.push({ k: 'tool', id: 'y' + i, name: 'run_command', args: '{}', status: 'ok', output: '' });
    window.__logStore.setLive(sid, { running: true, startedAt: Date.now(), items: items });
    let i = 0;
    while (i++ < 20 && lg.querySelectorAll('details.tool').length < 12) { await new Promise(function(r){ setTimeout(r, 150); }); }
    const sum = lg.querySelector('details.toolhub > summary');
    if (sum && !lg.querySelector('details.toolhub').open) sum.click();
    await new Promise(function(r){ setTimeout(r, 400); });
    const b = lg.querySelector('details.toolhub > .hubBody');
    const out = b ? {
      clientH: b.clientHeight, scrollH: b.scrollHeight,
      overflow: getComputedStyle(b).overflowY,
      canScroll: (function(){ b.scrollTop = b.scrollHeight; return b.scrollTop; })(),
      contain: getComputedStyle(b).overscrollBehaviorY,
    } : null;
    try { window.__logStore.setLive(sid, null); } catch (e) {}
    return out;
  `);
  t.ok('真机：柜子内容区被限高在 340 附近', r5 && r5.clientH > 200 && r5.clientH <= 345, JSON.stringify(r5));
  t.ok('真机：内容比框高 → 框里滚得动（scrollHeight > clientHeight 且 scrollTop 能走）',
    r5 && r5.scrollH > r5.clientH + 40 && r5.canScroll > 40, JSON.stringify(r5));

  cdp.close();
}

t.done();
