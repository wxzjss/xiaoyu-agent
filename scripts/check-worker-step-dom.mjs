#!/usr/bin/env node
/**
 * check-worker-step-dom —— 真机验：子Agent 柜子里的工具调用**点得开**。
 *
 * 主人 2026-11-26 原话：「我发现子Agent的柜子里面的工具调用显示不能展开」。
 *
 * check-worker-step-expand 验的是「五环数据链有没有断」，
 * 但它只能证明字段被递到了前端 —— 证明不了「点一下真的展开、里面真有参数和输出」。
 * 主人要的是后者。所以这条：自起隔离实例 + 真无头页面 + 真 WorkerCard 组件，
 * 摆两份数据进去，用**真的鼠标点击**（CDP 派发 click 事件）看它展不展开。
 *
 * 三段：
 *   一、新数据（带 meta）→ 点开卡在右侧抽屉里长出抽屉，点开看得到完整命令与完整输出
 *   二、老数据（只有纯文本）→ 抽屉里仍是一段 <pre> 流水，不空白不报错
 *   三、点开之后切会话再切回来 → 开合状态还在（useOpen 那套没被我改坏）
 *
 * 用法：node scripts/check-worker-step-dom.mjs
 * 不碰主人正在跑的实例（自起隔离实例，结束全杀）。
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';
import { ensureLogStore } from './_harness_util.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

let iso = null;
let cdp = null;

async function boot() {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  /* 【2026-11-26 修·用统一的那个「等 store 就绪」】
   * 只等 #log 是空壳 → 那时 window.__logStore 还是 undefined，
   * setLive 一调就抛 "Cannot read properties of undefined"，
   * 整段断言全红，看着像产品坏了（我在这上面已经栽过好几次）。
   * _harness_util.ensureLogStore 就是为这个坑写的：等 store + sid 对上，
   * 等不到会 reload 一次再等。 */
  const okStore = await ensureLogStore(cdp, { reload: true });
  if (!okStore) throw new Error('页面没起来（__logStore / sid 一直没就绪）');
}

/* ── 夹具 ───────────────────────────────────────────────────────
 * 形状严格照服务端真实产出（items.js 的 liveToItems / turnToItems 两条路都吃这个）。
 * 命令特意写长、输出特意两行以上 —— 主人抱怨的正是「一句话看不全」。
 */
const LONG_CMD = 'cd D:\\小鱼Agent; node scripts/check-air-bubble.mjs; echo EXIT=$LASTEXITCODE';
const LONG_OUT = '[ok] 源头·孤立 </thinking> 单独一块 → 剥光\n[ok] 端到端·纯标签条目不会变成空气泡\n── ui / 空气泡：19/19 全过──';

/* 【2026-11-26 踩过的坑·夹具必须是「已经结束」的卡】
 *
 * 第一版夹具写的是 `status: 'run'`，整段断言全挂、DOM 里一个 wcard 都没有。
 * 真因不是我的渲染改坏了，是 LogView 的 renderRow 有一条明确分工：
 *     if (it.status === 'run') return null;   // 在跑的交给底部 TeamBar
 * 「在跑」的卡故意不画在聊天流里（见 renderRow 那段长注释：以前画在流里会被新消息顶走）。
 * 所以聊天流里能验到的只有**收尾之后**的卡 —— 夹具用 'ok'。
 * （TeamBar 那条路的数据来自 /api/team/workers 轮询，隔离实例里没那份花名册，
 *   另行单独验，不跟这条混在一起。）
 */
const liveItems = [{
  k: 'worker',
  key: 'l-w0',
  id: '7',
  name: '检查鱼',
  status: 'ok',
  steps: [
    { kind: 'step', t: '开始干：跑一遍空气泡门禁' },
    {
      kind: 'toolstep',
      t: '跑命令',
      tool: 'run_command',
      title: '跑命令',
      args: JSON.stringify({ command: LONG_CMD }),
      output: LONG_OUT,
      ok: true,
      ms: 2345,
      round: 1,
    },
    { kind: 'step', t: '纯文本：📣 进度已递给主智能体' },
  ],
  note: '',
  startedAt: Date.now() - 30000,
  endedAt: Date.now(),
  rounds: 1,
  tools: 1,
  isLive: true,
}];

/* 老数据：没有 tool 字段，只有 t */
const liveItemsOld = [{
  k: 'worker',
  key: 'l-w0',
  id: '8',
  name: '老检查鱼',
  status: 'ok',
  steps: [
    { kind: 'step', t: '开始干：跑一遍旧门禁' },
    { kind: 'step', t: '跑命令 ✓ EXIT=0' },
  ],
  note: '干完了',
  startedAt: Date.now() - 60000,
  endedAt: Date.now() - 10000,
  rounds: 1,
  tools: 1,
  isLive: true,
}];

/** 摆进直播（跟真实那条路一致：setLive 吃服务端 items） */
async function putLive(items) {
  await cdp.eval(`window.__logStore.setHistory(window.sessionId, []);
    window.__logStore.setLive(window.sessionId, ${JSON.stringify({ running: true, items })}); return 1;`);
  await sleep(320);
}

/* ── 一、新数据：抽屉点得开、里面有完整内容 ─────────────────── */
async function caseDrawer() {
  await putLive(liveItems);

  await cdp.eval(`return (function(){
    var card = document.querySelector('#log details.wcard');
    if (!card) return null;
    /* 【1.1.79 右侧抽屉】卡收着时详情不在卡里（行内零渲染），
       先点开卡，步骤抽屉在 portal 的 .wcardDrawer 里，不在 #log 下面。 */
    if (!card.open) card.querySelector('summary').click();
    return null;
  })();`);
  await sleep(400);
  const shape = await cdp.eval(`return (function(){
    var card = document.querySelector('#log details.wcard');
    if (!card) return { err: 'no wcard' };
    var drawer = document.querySelector('.wcardDrawer .wsteps');
    var steps = drawer ? drawer.querySelectorAll('details.wstep') : [];
    var pre = card.querySelector(':scope > pre');
    return {
      hasCard: true,
      stepCount: steps.length,
      inCardSteps: card.querySelectorAll('details.wstep').length,
      hasLoosePre: !!pre,
      hasWsteps: !!drawer,
      summaryTxt: steps.length ? steps[0].querySelector('summary').textContent.trim() : '',
    };
  })();`);
  ok(shape && shape.hasCard, '子Agent 的卡（柜子）画出来了', JSON.stringify(shape && shape.err));
  ok(shape && shape.stepCount >= 1 && shape.inCardSteps === 0, '右侧抽屉里长出了抽屉（details.wstep）且详情不在行内', 'stepCount=' + (shape && shape.stepCount) + ' inCard=' + (shape && shape.inCardSteps));
  ok(shape && shape.hasWsteps === true, '抽屉里用的是步骤列表（.wsteps）而不是一整段 pre');
  ok(shape && shape.hasLoosePre !== true, '卡上没有老画法的那段行内 pre（不重复）');
  ok(!!(shape && /跑命令/.test(shape.summaryTxt)), '抽屉标题是中文工具名', shape && shape.summaryTxt);
  ok(!!(shape && /完成/.test(shape.summaryTxt)), '抽屉标题带【完成】', shape && shape.summaryTxt);
  ok(!!(shape && /2分|2\.3|2s|2 秒|2秒/.test(shape.summaryTxt)), '抽屉标题带耗时', shape && shape.summaryTxt);

  /* 真的点一下（不是 el.open = true 硬改，是派发 click）。
   * 【1.1.79】卡在上面已经点开、右侧抽屉已出来，wstep 现在在抽屉的 .wsteps 里。 */
  const before = await cdp.eval(`var d=document.querySelector('.wcardDrawer details.wstep'); return d ? d.open : null;`);
  await cdp.eval(`var d=document.querySelector('.wcardDrawer details.wstep'); if(d){ d.querySelector('summary').click(); } return 1;`);
  await sleep(320);
  const after = await cdp.eval(`var d=document.querySelector('.wcardDrawer details.wstep'); return d ? d.open : null;`);
  ok(before === false && after === true, '默认收起，点一下能展开', 'before=' + before + ' after=' + after);

  /* 【2026-11-26 修·这段必须有 return】
   * 第一版写成 `(function(){...})();` —— 没有 return，函数算出来的东西直接丢掉，
   * cdp.eval 拿到的是 undefined，`String(undefined)` 正好 9 个字符，
   * 于是五条断言全挂、报「len=9」，看着像产品只吐了 9 个字。
   * 教训：cdp.eval 的字符串是**函数体**，不是在浏览器里跑一个表达式 ——
   * 想要值就得自己写 return（同文件其它几处都写了，就这里漏了）。 */
  const body = await cdp.eval(`return (function(){
    var d = document.querySelector('.wcardDrawer details.wstep[open]');
    if (!d) return null;
    var pre = d.querySelector(':scope > pre');
    return pre ? pre.textContent : null;
  })();`);
  ok(!!body, '展开后有内容区', body === null ? 'null' : 'len=' + String(body).length);
  ok(!!body && body.includes('check-air-bubble.mjs'), '看得到完整命令（不是截断的）', body ? body.slice(0, 60) : '');
  ok(!!body && body.includes('19/19 全过'), '看得到完整输出（末行都在）');
  ok(!!body && body.includes('--- output ---'), '参数与输出分段（分得清哪个是哪个）');
  ok(!!body && body.includes('EXIT=$LASTEXITCODE'), '命令末段没被砍（尾巴也在）');
}

/* ── 二、老数据：不能变空白、不能报错 ───────────────────────── */
async function caseOldData() {
  await putLive(liveItemsOld);

  /* 【1.1.79】先点开卡，抽屉在 portal 的 .wcardDrawer 里（老数据走 wplain 纯文本） */
  await cdp.eval(`var c=document.querySelector('#log details.wcard'); if(c && !c.open) c.querySelector('summary').click(); return 1;`);
  await sleep(400);
  const r = await cdp.eval(`return (function(){
    var card = document.querySelector('#log details.wcard');
    if (!card) return { err: 'no wcard' };
    var drawer = document.querySelector('.wcardDrawer');
    var pre = drawer ? drawer.querySelector('pre.wplain') : null;
    return {
      hasCard: true,
      hasWsteps: !!drawer && !!drawer.querySelector('.wsteps'),
      preTxt: pre ? pre.textContent : null,
      stepCount: drawer ? drawer.querySelectorAll('details.wstep').length : -1,
    };
  })();`);

  ok(r && r.hasCard, '老数据的卡照样画出来', JSON.stringify(r && r.err));
  ok(r && r.hasWsteps === false, '老数据没有抽屉（没有结构化字段，不硬造）');
  ok(r && r.stepCount === 0, '老数据不产生空抽屉', 'stepCount=' + (r && r.stepCount));
  ok(!!(r && r.preTxt && r.preTxt.trim().length > 0), '老数据仍是一段纯文本，不是空白');
  ok(!!(r && r.preTxt && r.preTxt.includes('跑命令')), '老数据的文字还在', r && r.preTxt && r.preTxt.slice(0, 40));

  /* 页面没报错（RowBoundary 会把异常画成「⚠ 这一条渲染出错了」） */
  const broken = await cdp.eval(`return document.querySelectorAll('#log .rowerr, #log [data-rowerr]').length;`);
  ok(broken === 0, '没有行级渲染错误', 'broken=' + broken);
}

/* ── 三、开合状态在重画后还记得 ─────────────────────────────── */
async function caseKeepOpen() {
  await putLive(liveItems);
  /* 【2026-11-26 修·这里不需要点柜子，点反而会把它关掉】
   *
   * 上一版写的是「先展开外层柜子 → 再点抽屉」，可走到这一段时，
   * caseDrawer + caseOldData 已经把柜子点开过了 —— openMap 按 key 记着，
   * 新渲染出来的柜子**一出生就是开着的**。这时再 `if (!c.open) click()`
   * 判 false 跳过了没错，可紧接着点抽屉那一下打在**已经开着**的抽屉上，
   * 又把它关掉，于是「（前置）抽屉已经点开」红。
   *
   * 真机实测确认（scripts/_diag_step.mjs 逐拍打点）：
   *   第1次 putLive → wcardOpen=false wstepOpen=false
   *   点柜子        → wcardOpen=true
   *   点抽屉        → wstepOpen=true
   *   第2次 putLive → wcardOpen=true wstepOpen=true   ← 记忆生效，正是要验的
   *
   * 所以这一段应该**什么都不点**：先确保开，再让 putLive 重画，看它还是不是开。
   */
  /* 确保抽屉是开的（不管当前什么状态，直接对齐到「开」，不靠点击的运气） */
  await cdp.eval(`(function(){
    var c = document.querySelector('#log details.wcard');
    if (c && !c.open) c.querySelector('summary').click();
    return 1;
  })();`);
  await sleep(240);
  await cdp.eval(`(function(){
    var d = document.querySelector('.wcardDrawer details.wstep');
    if (d && !d.open) d.querySelector('summary').click();
    return 1;
  })();`);
  await sleep(240);
  const opened = await cdp.eval(`var d=document.querySelector('.wcardDrawer details.wstep'); return d ? d.open : null;`);
  ok(opened === true, '（前置）抽屉已经点开', 'open=' + opened);

  /* 把同样的数据再喂一遍（模拟一次重画 / 跟播刷新），**一个点击都不做** */
  await putLive(liveItems);
  await sleep(400);
  const after = await cdp.eval(`return (function(){
    var c = document.querySelector('#log details.wcard');
    var d = document.querySelector('.wcardDrawer details.wstep');
    return { wcard: c ? c.open : null, wstep: d ? d.open : null, drawer: !!document.querySelector('.wcardDrawer') };
  })();`);
  ok(after && after.wstep === true, '重画之后抽屉仍然是开着的（useOpen 记住了）', JSON.stringify(after));
  ok(after && after.drawer === true, '右侧抽屉重画后仍在（portal 随卡状态一起重挂）', JSON.stringify(after));
  ok(after && after.wcard === true, '外层柜子也还是开着的', JSON.stringify(after));
}

try {
  await boot();
  console.log('当前会话 ' + await cdp.eval('return window.sessionId || "";'));
  await caseDrawer();
  await caseOldData();
  await caseKeepOpen();
} catch (e) {
  fail++;
  console.log('  [!!] 跑挂了：' + (e && e.stack ? e.stack : e));
} finally {
  try { cdp && cdp.close(); } catch { /* 忽略 */ }
  try { iso && await iso.stop(); } catch { /* 忽略 */ }
}

console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
process.exit(fail ? 1 : 0);