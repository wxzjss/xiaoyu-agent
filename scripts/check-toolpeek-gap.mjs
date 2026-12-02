#!/usr/bin/env node
/**
 * check-toolpeek-gap.mjs — 【柜门灰字 与 柜里工具行灰字，离蓝字的间隔必须一样】
 *
 * 主人 2026-11-24 原话：
 *   「柜子里的工具调用显示的标题上的灰字太靠近蓝字了，
 *     改成和柜子标题上的灰字与蓝字之间的间隔一样」
 *
 * 病根（不是「差一点」，是**两边根本没用同一把尺子**）：
 *   · 柜门  `details.toolhub > summary` 有 `gap:8px`，灰字 `.hubpeek` **另外**还有
 *           `margin-left:10px` → 实际间隔 18px
 *   · 工具行 `details.tool > summary` 也有 `gap:8px`，可 `.toolpeek` **没有任何 margin**
 *           → 实际间隔只有 8px，于是贴着蓝字
 *
 * 这条门禁**不验 CSS 里写了什么**，验的是**屏幕上量出来的像素**：
 * 只有真机量才能保证「以后谁改 gap 或改 font-size 把两者又弄岔了」也抓得住。
 * 老实说：两个选择器各写一个 10px，如果哪天有人只改一个，纯源码门禁照样绿。
 *
 * 量法：取蓝字（.name / .hubname）的右边界、灰字（.toolpeek / .hubpeek）的左边界，
 * 间距 = 灰字.left - 蓝字.right。两处都量，要求**差不超过 1px**（亚像素舍入）。
 *
 * 跑法：node scripts/check-toolpeek-gap.mjs
 */
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  OK   ' + name); }
  else { fail++; console.log('  [!!] ' + name + (extra ? '  → ' + extra : '')); }
};

/**
 * 造一屏：一个柜子（柜门有灰字）+ 柜里两张工具卡（各带灰字）。
 *
 * 走 `window.__logStore.setHistory(sid, turns)` —— 这是 React 接管 #log 之后
 * 塞历史的**正门**。（`window.renderTurns` 已经被删了，见 check-reasoning-toggle
 * 2026-11-24 那次踩的坑：探针敲旧门，断言全拿空页面比。）
 */
const SEED = `
(function(){
  var sid = String(window.sessionId || '');
  if (!sid || !window.__logStore || !window.__logStore.setHistory) return 'no-store';
  var now = Date.now();
  var turns = [
    { role: 'user', text: 'QA 让灰字和蓝字拉开距离' },
    {
      role: 'assistant',
      text: 'QA 她干完活了。',
      rewindId: 1,
      ts: now,
      tools: [
        { name: 'read_file', args: { path: 'src/agent.mjs' }, status: 'ok', ms: 120, id: 't1', desc: '看 agent.mjs 的流式解析' },
        { name: 'run_command', args: { command: 'npm run check' }, status: 'ok', ms: 900, id: 't2', desc: '跑一遍全量回归' }
      ]
    }
  ];
  window.__logStore.setHistory(sid, turns);
  return 'ok';
})()
`;

/**
 * 量间距。
 *
 * 关键细节：柜门在**收起态**时灰字也画着（hubpeek 不依赖展开），
 * 而柜里的工具行必须先展开柜门才在 DOM 里。所以这里先点开柜门再量。
 *
 * 返回 {hub, tool, hubNameW, toolNameW} —— 量不到就返回 null，
 * 绝不返回一个 0 让断言「因为 0 == 0 所以通过」。
 */
const MEASURE = `
(function(){
  var out = { hub: null, tool: null, hubGapOk: false, toolGapOk: false };

  function gapOf(nameSel, peekSel, scope) {
    var root = scope ? document.querySelector(scope) : document;
    if (!root) return null;
    var n = root.querySelector(nameSel);
    var p = root.querySelector(peekSel);
    if (!n || !p) return null;
    var nr = n.getBoundingClientRect();
    var pr = p.getBoundingClientRect();
    if (!nr.width || !pr.width) return null;   /* 没真画出来 */
    return Math.round((pr.left - nr.right) * 10) / 10;
  }

  /* 柜门：.hubname（蓝）→ .hubpeek（灰） */
  out.hub = gapOf('.hubname', '.hubpeek', 'details.toolhub > summary');

  /* 柜里第一张工具行：.name（蓝）→ .toolpeek（灰） */
  out.tool = gapOf('.name', '.toolpeek', 'details.toolhub details.tool > summary');

  out.hubGapOk = out.hub !== null;
  out.toolGapOk = out.tool !== null;
  out.hasHub = !!document.querySelector('details.toolhub');
  out.toolCount = document.querySelectorAll('details.toolhub details.tool').length;
  /* 【2026-12-01 加·把两个灰字的实际宽度也带出来】
   * gapOf 在「元素宽度为 0」时返回 null。可 null 有两种意思：
   *   a) 布局还没算完（resize 之后那一拍）—— 等一会儿就该有了；
   *   b) 灰字真被 flex 压成 0 宽（产品 bug，窄窗口下看不见字）。
   * 光看 null 分不出是 a 还是 b，判红时也就说不清。把宽度带出来就能一眼分辨。 */
  (function () {
    var hp = document.querySelector('.hubpeek');
    var tp = document.querySelector('.toolpeek');
    out.hubPeekW = hp ? Math.round(hp.getBoundingClientRect().width * 100) / 100 : null;
    out.toolPeekW = tp ? Math.round(tp.getBoundingClientRect().width * 100) / 100 : null;
  })();
  return out;
})()
`;

let iso = null;
let cdp = null;

/**
 * 【2026-11-26 加·统一收口：绝不让 `return` 后面紧跟换行】
 *
 * 这类门禁的通用写法是把一段模板字符串拼在 `return` 后面：
 *     go(MEASURE)
 * 而 MEASURE / SEED 这种模板字符串**开头就带换行**，于是拼出来是
 *     return
 *     (function(){…})()
 * JS 的自动分号插入（ASI）在 `return` + 换行处直接补分号 → `return;`
 * → 表达式照常执行、返回值恒为 undefined。
 *
 * 本脚本里 SEED 和 MEASURE 都中招了，一共 6 处。一处处改一处处漏，
 * 所以收口成一个函数：**先 trim、再包括号**，从语法上断掉 ASI。
 * 以后新加的表达式只要走 go()，就不会再踩。
 */
async function go(expr) {
  /* 注意：传进来的是**表达式本身**，不是带 return 的语句 —— return 由这里统一加。
   * （第一版写成 `'return (' + expr + ')'`，而调用处传的已经是
   *  `'return {...}'` 那种完整语句，就变成 `return (return {...})` → 语法错 →
   *  boot 一直失败、报「页面没就绪」。这类二次封装的坑要显式写明。） */
  return cdp.eval('return (' + String(expr).trim() + ');');
}

async function boot() {
  iso = await startIsolated();
  console.log('隔离实例 ' + iso.base + '（CDP ' + iso.cdpPort + '）');
  cdp = await connect({ port: iso.cdpPort });
  /**
   * 【2026-12-01 修·同 check-reasoning-toggle：#log+sessionId+__logRoot 一出现就说「就绪」
   *  太早了，seed 会被随后跑完的 bootSessions→createSessionEx 的 `logSetHistory([])` 清掉。
   *   加压复现：单跑 0/8 全挂、全量 7/1；收口到 waitPageHome 之后 8/0。
   *   超时 90s —— 满载实测页面要 61 秒才把首屏画出来。 */
  if (!(await waitPageHome(cdp, { label: 'check-toolpeek-gap' }))) {
    throw new Error('页面没就绪（等不到首屏真实内容：turns / .msg 一直是空的）');
  }
}

/** 等到柜子和两张工具卡真画出来（轮询，不赌固定时长） */
async function waitPainted() {
  for (let i = 0; i < 40; i++) {
    const s = await go(MEASURE);
    if (s && s.hasHub && s.toolCount >= 2) return s;
    await sleep(200);
  }
  const last = await go(MEASURE);
  throw new Error('8 秒内没画出柜子+工具行：' + JSON.stringify(last));
}

async function main() {
  await boot();
  /* 【2026-11-26 修·这条门禁从写下那天起就没跑通过】
   *
   * SEED 是个模板字符串，开头就是换行。拼出来是：
   *     return
   *     (function(){ … })()
   * 而 `return` 后面紧跟换行时 **ASI 会自动补分号** → 变成 `return;` →
   * 表达式照常执行、返回值恒为 undefined → 断言「夹具塞不进去：undefined」。
   *
   * 阴险之处：SEED 里那个 IIFE 是**真的执行了**，页面历史也真的塞进去了，
   * 所以肉眼看页面是正常的，只有这一句 'ok' 校验会红 —— 看起来像环境问题。
   * 现在用 trim 去掉开头空白（顺带也修了结尾的换行），并用括号包住表达式，
   * 从语法上断掉 ASI 这条路。 */
  const seeded = await go(SEED);
  if (seeded !== 'ok') throw new Error('夹具塞不进去：' + seeded);

  /* 兜门先展开 —— 柜里的工具行只有展开后才是「真在屏幕上」，量出来的才有意义 */
  await cdp.eval('var d=document.querySelector("details.toolhub"); if(d) d.open=true; return 1;');
  await waitPainted();
  await sleep(300);

  console.log('\n一、两处间隔都是屏幕上真量出来的');
  let s = await go(MEASURE);
  ok(s.hasHub === true, '柜子画出来了');
  ok(s.toolCount >= 2, '柜里有 ≥2 张工具行（' + s.toolCount + ' 张）');
  ok(s.hub !== null, '量到柜门「蓝字→灰字」间隔', JSON.stringify(s));
  ok(s.tool !== null, '量到工具行「蓝字→灰字」间隔', JSON.stringify(s));

  console.log('\n二、两者必须一样（±1px 亚像素容差）');
  console.log('     柜门间隔 = ' + s.hub + 'px ｜ 工具行间隔 = ' + s.tool + 'px');
  const diff = (s.hub !== null && s.tool !== null) ? Math.abs(s.hub - s.tool) : null;
  ok(diff !== null && diff <= 1,
    '工具行灰字离蓝字的间隔 = 柜门那一档（差 ' + diff + 'px）',
    '柜门 ' + s.hub + 'px / 工具行 ' + s.tool + 'px');

  console.log('\n三、反向守卫：不许为了「对齐」把两个都改成 0');
  ok(s.hub !== null && s.hub > 4,
    '柜门间隔不是贴着（>4px，实测 ' + s.hub + 'px）—— 别用「两边都改小」蒙混');
  ok(s.tool !== null && s.tool > 4,
    '工具行间隔不是贴着（>4px，实测 ' + s.tool + 'px）');

  /**
   * 四、缩窄窗口再量一次 —— 灰字是 flex 可伸缩的那一个，
   * 窗口一变窄它就会被压。要求压完之后**间隔仍然相等**：
   * 间隔是 margin/gap 的事，不该随宽度变。
   */
  console.log('\n四、窗口变窄，间隔不许跟着变');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 520, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  /**
   * 【2026-12-01 修·resize 之后别赌固定 500ms】
   *
   * 全量回归里这一节报 `柜门 nullpx / 工具行 nullpx`（第四节唯一一挂，前三节全过）。
   * `gapOf` 在元素宽度为 0 时返回 null —— 而 resize 之后的**布局还没重算完**时量，
   * 宽度就是 0。单跑时机器闲、500ms 够；全量时前面压了几百条门禁，500ms 不够。
   *
   * 改成轮询到「两处都真量出来了」为止（最多 8 秒）。仍然 null 才判红，
   * 并且把两个灰字的实际宽度一起打出来 —— 那是「真被压成 0 宽」还是
   * 「一直没布局完」，一眼就能分。
   */
  let narrow = await go(MEASURE);
  for (let i = 0; i < 40 && !(narrow && narrow.hub !== null && narrow.tool !== null); i++) {
    await sleep(200);
    narrow = await go(MEASURE);
  }
  const ndiff = (narrow.hub !== null && narrow.tool !== null)
    ? Math.abs(narrow.hub - narrow.tool) : null;
  ok(ndiff !== null && ndiff <= 1,
    '窄窗口（520px）下两处间隔仍然一样',
    '柜门 ' + narrow.hub + 'px / 工具行 ' + narrow.tool + 'px'
      + '（灰字实宽：柜门 ' + narrow.hubPeekW + 'px / 工具行 ' + narrow.toolPeekW + 'px）');
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await sleep(300);

  console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂\n');
  try { await iso.stop(); } catch (e) {}
  process.exit(fail ? 1 : 0);
}

main().catch(async (e) => {
  console.error('[check-toolpeek-gap] 出错：', e && e.message ? e.message : e);
  try { await iso?.stop?.(); } catch (err) {}
  process.exit(1);
});