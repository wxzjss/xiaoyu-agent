#!/usr/bin/env node
/**
 * 【2026-11-11 加·小鲸名字颜色·真机实测】
 * 【2026-11-24 重写·判据跟着实现走（见 docs/流式渲染根治计划书.md 第 19 节）】
 *
 * 为什么不能只读一眼稳定态：
 *   本地回环下 /api/agents 几毫秒就回来了，改前改后**都是蓝的** —— 这种测法永远抓不到。
 *   主人看到白的那一刻是**节点创建的那一帧**，而且重启后那一次网络往返不会那么快。
 *   所以这里做两件事：
 *     ① 在文档执行前注入 MutationObserver，记下每个新 .msg 出现那一拍的 .role 颜色；
 *     ② 把 /api/agents 人为拖慢（默认 2500ms，可用 XY_AGENTS_DELAY 调）——
 *        模拟重启后「颜色表还没回来，历史已经画完了」那一拍。
 *
 * 【2026-11-24 修掉三条陈旧判据 —— 原来 8 条一直红，红到没人看】
 *   ① `?s=<sid>` 根本没人读：全仓 `URLSearchParams` 出现 0 次。会话入口是
 *      `localStorage['mini-agent.sessionId']`（index.html:7900 定义 / :22363 启动读）。
 *      原来探针开的是一个**空会话**，于是「屏幕上画出了历史」永远 0 条。
 *   ② 历史里小鲸是 `kind:'say'` → MateBubble → `msg whale whaleSelf`，
 *      不是 `.msg.assistant`（LogView.jsx:691）。原来断言全用 `/assistant/` 过滤，
 *      明明 READ 里算了 `whale` 却一次都没用上 —— 知道正确答案，拿另一把尺去量。
 *   ③ `window.__mateColors` 是 index.html 模块内 `const Map`，没挂到 window，
 *      永远 `no-map`；`localStorage['xy_mateColors.v1']` 这个缓存键源码里也不存在。
 *      所以「断网用缓存色」那一档是测一个**已经不存在**的机制。
 *
 * 现在只守产品**真的承诺**的四件事：
 *   A. 历史里小鲸署名「创建那一拍 + 稳定态」都是蓝的（三档网络都不许白）；
 *   B. 小鱼（并排说话者）署名是她的 #f0a6a0，首拍也不许白；
 *   C. 自建卡（小白曦）的颜色来自 /api/agents，表回来后能自己重渲染成新色；
 *   D. 断网时自建卡回落默认白 —— 这是**已知降级**，写进判据让它显式化，不是承诺。
 *
 * 环境：隔离实例（临时数据目录 + 独立端口 + 独立 headless 浏览器），不碰主人那份。
 * 用法：node scripts/check-whale-color.mjs
 */
import { copyFileSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './_cdp-connect.mjs';
import { startIsolated } from './_test-instance.mjs';

const SID = process.env.XY_WHALE_SID || 'smwa2p0lqyxjo';
const AGENTS_DELAY = Number(process.env.XY_AGENTS_DELAY || 2500);
const USER_DATA = process.env.XY_USER_DATA
  || join(process.env.APPDATA || '', '小鱼Agent', 'data');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 产品里小鲸 / 小鱼的固定署名色（CSS 写死，见 public/index.html:382/386） */
const BLUE = 'rgb(122, 168, 232)';   // .whale .role
const PINK = 'rgb(240, 166, 160)';   // .assistant / .msg.mate 的 --whoC 兜底
const GRAY = 'rgb(230, 230, 230)';   // --whoC 默认
const CARD0 = 'rgb(51, 119, 170)';   // 小白曦 ag_qa_bx = #3377aa
const CARD1 = 'rgb(255, 107, 107)';  // 临时改成 #ff6b6b

const normFn = `
  var norm = function (el) {
    var rl = el.querySelector && el.querySelector('.role');
    if (!rl) return null;
    var nm = String(rl.textContent || '').replace(/\\s*·\\s*姐妹\\s*/g, '').trim();
    var cs = getComputedStyle(rl);
    return {
      cls: String(el.className || ''),
      who: nm,
      inline: String(rl.style.color || ''),
      whoC: String(el.style.getPropertyValue('--whoC') || ''),
      color: cs.color,
    };
  };
`;

const READ = `return (function(){
  ${normFn}
  var rows = [];
  document.querySelectorAll('#log .msg').forEach(function (el) {
    var r = norm(el); if (r) rows.push(r);
  });
  var FC = Array.isArray(window.__firstColors) ? window.__firstColors : [];
  return {
    total: rows.length,
    rows: rows,
    whale: rows.filter(function (r) { return /\\bwhale\\b/.test(r.cls) && r.who === '小鲸'; }),
    xiaoyu: rows.filter(function (r) { return /\\bmate\\b/.test(r.cls) && r.who === '小鱼'; }),
    card: rows.filter(function (r) { return /\\bmate\\b/.test(r.cls) && r.who === '小白曦'; }),
    firstWhale: FC.filter(function (x) { return /\\bwhale\\b/.test(x.cls) && x.who === '小鲸'; }),
    firstXiaoyu: FC.filter(function (x) { return /\\bmate\\b/.test(x.cls) && x.who === '小鱼'; }),
    firstCard: FC.filter(function (x) { return /\\bmate\\b/.test(x.cls) && x.who === '小白曦'; }),
    colorProbe: (function(){ try { return window.mateColorOf ? window.mateColorOf('小白曦') : 'no-fn'; } catch(e){ return 'err'; } })(),
    /* 断网档必须真的断：不然「回落默认白」那条断言就是在自欺欺人 */
    agentsBlocked: !!window.__agentsBlocked,
  };
})();`;

/** 注入到每份新文档：选会话 + 记录「节点创建那一拍」的颜色 + 拖慢 /api/agents */
const INJECT = `
(function(){
  /* 【2026-11-24 修】会话入口不是 ?s=，是这台设备「上次看的那个会话」。
   * 不设它，bootSessions 挑不到就自己新建一个空会话，屏幕上 0 条消息。 */
  try { localStorage.setItem('mini-agent.sessionId', ${JSON.stringify(SID)}); } catch (e) {}

  window.__firstColors = [];
  ${normFn}
  var take = function (el) {
    var r = norm(el);
    if (!r) return;
    window.__firstColors.push({
      cls: r.cls, who: r.who, inline: r.inline, color: r.color,
      t: Math.round(performance.now()),
    });
  };
  var scan = function (node) {
    if (!node || node.nodeType !== 1) return;
    if (node.classList && node.classList.contains('msg')) take(node);
    if (node.querySelectorAll) node.querySelectorAll('.msg').forEach(take);
  };
  var start = function () {
    try {
      new MutationObserver(function (recs) {
        recs.forEach(function (r) { r.addedNodes.forEach(scan); });
      }).observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  };
  if (document.documentElement) start();
  else document.addEventListener('readystatechange', start, { once: true });

  /* 拖慢 /api/agents：模拟重启后颜色表还没回来的那一拍 */
  var DELAY = ${AGENTS_DELAY};
  var origFetch = window.fetch;
  window.__agentsDelay = DELAY;
  window.fetch = function (u, o) {
    var url = String((u && u.url) || u || '');
    if (url.indexOf('/api/agents') >= 0 && url.indexOf('/api/agents/') < 0 && DELAY > 0) {
      return new Promise(function (res) { setTimeout(res, DELAY); })
        .then(function () { return origFetch.call(window, u, o); });
    }
    return origFetch.call(window, u, o);
  };
})();
`;

/**
 * 会话从哪来？
 *   ① 真实会话文件还在（XY_WHALE_SID 可换号）→ 只读复制，保留原样复现能力；
 *   ② 文件不在（现在的常态）→ 自造隔离会话：按**产品真实落盘形状**造。
 *
 * 【字段名注意】会话文件里消息正文是 `content`（server.mjs select 的 turns 转换
 * 只读 m.content / m._who / m.at —— 写成 text 会被整条滤掉，turns 变空）。
 *
 * 【2026-11-24 修·自造数据要按产品真实形状造】
 *   小鲸（主声）落盘是 `{ _whale, _who, _card, _cardVoice }` 四件套；
 *   别人并排插话落盘带 `_whaleSide: true`。
 *   这里第三种人（小白曦）是**自建卡**，颜色必须来自 /api/agents —— 只有它才测得出
 *   「颜色表回来后自己重渲染」这条，小鲸是 CSS 写死的蓝，测不了。
 */
(async () => {
  let inst = null;
  let pass = 0, fail = 0;
  const ok = (c, m, extra) => {
    if (c) { pass++; console.log('  OK   ' + m); }
    else { fail++; console.log('  [!!] ' + m + (extra ? '  → ' + extra : '')); }
  };
  const allSame = (rows, want) => rows.filter((r) => r.color !== want);
  const fmt = (rows) => rows.map((r) => r.who + ':' + r.color).join(' / ') || '(无)';

  const _isoPort = Number(process.env.XY_CHECK_PORT) || 8795;
  const _isoCdp = Number(process.env.XY_CHECK_CDP) || 9223;
  inst = await startIsolated({ appPort: _isoPort, cdpPort: _isoCdp });
  console.log('隔离实例: ' + inst.base + '   （/api/agents 延迟 ' + AGENTS_DELAY + 'ms）');
  try {
    const src = join(USER_DATA, '.state', 'sessions', SID + '.json');
    const dstDir = join(inst.dataDir, '.state', 'sessions');
    mkdirSync(dstDir, { recursive: true });
    if (existsSync(src)) {
      copyFileSync(src, join(dstDir, SID + '.json'));
      console.log('已复制会话 ' + SID + '（只读副本）');
    } else {
      const _ts = Date.now();
      const _rounds = [];
      for (let i = 1; i <= 4; i++) {
        _rounds.push({ role: 'user', content: '小鲸测试问题第' + i + '句，历史气泡颜色要用。', at: _ts + i * 1000 });
        _rounds.push({
          role: 'assistant',
          content: '小鲸测试回答第' + i + '句，署名必须是蓝色。',
          _who: '小鲸', _whale: '小鲸', _card: 'xiaojing', _cardVoice: true,
          at: _ts + i * 1000 + 500,
        });
      }
      /* 自建卡：颜色走 /api/agents 的 colors['ag_qa_bx'] */
      _rounds.push({ role: 'user', content: '让小白曦也说两句。', at: _ts + 6000 });
      for (let i = 1; i <= 2; i++) {
        _rounds.push({
          role: 'assistant',
          content: '小白曦测试插话第' + i + '句，署名用卡上的 #3377aa。',
          _whaleSide: true, _whale: '小白曦', _who: '小白曦', at: _ts + 6000 + i * 500,
        });
      }
      /* 小鱼：并排说话者，署名是她自己的 #f0a6a0（CSS 兜底，不走颜色表） */
      _rounds.push({ role: 'user', content: '再来一句，小鱼也说说。', at: _ts + 8000 });
      _rounds.push({
        role: 'assistant', content: '小鱼测试插话一句，署名必须是 #f0a6a0 的粉橙。',
        _whaleSide: true, _whale: '小鱼', _who: '小鱼', at: _ts + 8500,
      });
      writeFileSync(join(dstDir, SID + '.json'), JSON.stringify({
        id: SID, title: '__qa_whale_color__', createdAt: _ts, updatedAt: _ts,
        messages: _rounds, rewinds: [],
      }, null, 2), 'utf8');
      console.log('真实会话 ' + SID + ' 不在（已删），改用自造隔离会话'
        + '（4 轮小鲸 + 2 句小白曦 + 1 句小鱼）');
    }

    /**
     * 【2026-11-24 加·先验「服务端吃没吃下这份自造会话」】
     *
     * 踩过的坑：有一次屏幕上 0 条消息，而 `/api/sessions` 明明列着它 ——
     * 这种「列表里有、画不出来」最难查。所以先把 select 的结果验一遍：
     * 真吃了（turns>0）才往下走；没吃就直接报「服务端没接受这份夹具」，
     * 不要让它伪装成一条配色断言失败。
     *
     * 顺带解释另一个坑：`startIsolated` 启动浏览器时**直接把 app 首页当启动页**，
     * 所以浏览器会先自己加载一次（那时我们的会话文件还没写进去，它会 auto 建一个空会话）。
     * 夹具就位的那个 load 可能在它之后、也可能夹在中间 —— 这就是为什么下面
     * 允许「画不出来就再开一次」，而不是把一次时序当产品 bug。
     */
    const pre = await fetch(inst.base + '/api/sessions/select', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: SID }),
    }).then((r) => r.json().catch(() => null));
    const preTurns = (pre && pre.session && (pre.session.turns || pre.session.messages)) || [];
    ok(preTurns.length > 0, '服务端吃下了自造会话（select 回 ' + preTurns.length + ' 个 turn）');

    const cdp = await connect({ port: inst.cdpPort, match: String(new URL(inst.base).port) });
    await cdp.send('Page.enable', {});
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INJECT });

    /**
     * 打开首页 = 「重启后点开这个会话」。
     *
     * 【2026-11-24 修】以前是 `?s=<sid>`，可那个参数全仓没人读，开出来是空会话。
     * 现在靠 INJECT 里写的 localStorage（产品自己的「上次看的会话」），
     * 所以这里只要导航一次首页。
     *
     * 导航超时误报的历史：满载机器上 DOMContentLoaded 会超过默认 15 秒，
     * 所以时限 45 秒 + 失败重试一次（真坏了还是会连挂两次）。
     */
    let visit = 0;
    const open = async (label) => {
      const url = new URL('/', inst.base);
      let last = '';
      for (let attempt = 1; attempt <= 2; attempt++) {
        url.searchParams.set('qaVisit', String(++visit));
        if (await cdp.nav(url.href, { timeout: 45000, onFailure: (reason) => { last = reason; } })) return;
        console.log('  （' + label + ' 第 ' + attempt + ' 次导航没走完：' + last + '）');
      }
      throw new Error('配色探针：' + label + '，页面导航未完成：' + last);
    };
    /** 等画屏：轮询到 #log 里有消息为止（上限 8 秒），别用固定延时赌 */
    const waitPainted = async (ms) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        const n = await cdp.eval(`return document.querySelectorAll('#log .msg').length`).catch(() => 0);
        if (n > 0) return n;
        await sleep(250);
      }
      return 0;
    };

    await open('初次加载');
    let painted = await waitPainted(8000);
    if (!painted) {
      /* 浏览器启动时先自己加载过一次首页（那时夹具还没就位）。
       * 再开一次 = 主人手按一下刷新，属于正常操作，不是掩盖问题。 */
      console.log('  （第一次加载没画出来，再开一次）');
      await open('补一次加载');
      painted = await waitPainted(8000);
    }
    await sleep(AGENTS_DELAY + 800);

    const out = await cdp.eval(READ);
    ok(out.total > 0, '屏幕上画出了历史（共 ' + out.total + ' 条带署名的消息）');
    ok(out.whale.length > 0, '.msg.whale 里署名「小鲸」的有 ' + out.whale.length + ' 条',
      '全屏 who 名单：' + out.rows.map((r) => r.cls + ':' + r.who).join(' | '));
    console.log('  mateColorOf(\'小白曦\') = ' + out.colorProbe);

    console.log('  ── 稳定态：全部署名与颜色 ──');
    for (const r of out.rows) {
      console.log('     ' + r.cls + ' | ' + r.who + ' | ' + r.color
        + ' | inline=' + (r.inline || '空') + ' | --whoC=' + (r.whoC || '空'));
    }

    /* A. 小鲸：CSS 写死的冷蓝，首拍就得对，不依赖颜色表 */
    const whaleStableBad = allSame(out.whale, BLUE);
    ok(whaleStableBad.length === 0,
      '稳定态小鲸署名全是蓝的 ' + BLUE, fmt(whaleStableBad));
    ok(out.whale.every((r) => r.color !== GRAY), '没有一条小鲸落在默认白 ' + GRAY);
    ok(out.firstWhale.length > 0, '抓到 ' + out.firstWhale.length + ' 条小鲸「创建瞬间」样本');
    const whaleFirstBad = allSame(out.firstWhale, BLUE);
    ok(whaleFirstBad.length === 0,
      '小鲸创建那一拍就是蓝色（白样本 ' + whaleFirstBad.length + '/' + out.firstWhale.length + '）',
      fmt(whaleFirstBad));

    /* B. 小鱼：并排说话者，自己的 #f0a6a0 */
    ok(out.xiaoyu.length > 0, '.msg.mate 里署名「小鱼」的有 ' + out.xiaoyu.length + ' 条');
    const xyuBad = allSame(out.xiaoyu, PINK);
    ok(xyuBad.length === 0, '小鱼署名全是她自己的 #f0a6a0', fmt(xyuBad));
    const xyuFirstBad = allSame(out.firstXiaoyu, PINK);
    ok(xyuFirstBad.length === 0,
      '小鱼创建那一拍就是 #f0a6a0（异色样本 ' + xyuFirstBad.length + '/' + out.firstXiaoyu.length + '）',
      fmt(xyuFirstBad));

    /* C. 自建卡：颜色来自 /api/agents */
    ok(out.card.length > 0, '.msg.mate 里署名「小白曦」的有 ' + out.card.length + ' 条');
    const cardBad = allSame(out.card, CARD0);
    ok(cardBad.length === 0,
      '小白曦稳定态用的是卡上的 #3377aa（颜色表回来之后）', fmt(cardBad));

    /**
     * 【表回来了要能自己纠回来】内置兜底是兜底，真源仍是 /api/agents。
     * 把卡色改掉 → 重新加载 → 数据回来后必须自己重画成新色，
     * 不能靠谁去手工改 DOM（下一次渲染又会被覆盖回去）。
     */
    const agentsFile = join(inst.dataDir, '.state', 'agents.json');
    ok(existsSync(agentsFile), '隔离实例里有 .state/agents.json（颜色真源存在）');
    if (existsSync(agentsFile)) {
      const raw = JSON.parse(readFileSync(agentsFile, 'utf8'));
      raw.colors = raw.colors && typeof raw.colors === 'object' ? raw.colors : {};
      raw.colors.ag_qa_bx = '#ff6b6b';
      writeFileSync(agentsFile, JSON.stringify(raw, null, 2), 'utf8');
      console.log('  （把小白曦卡色临时改成 #ff6b6b，验「数据回来后会不会自动重渲染」）');

      await open('改色后加载');
      await waitPainted(8000);
      await sleep(AGENTS_DELAY + 1200);
      const later = await cdp.eval(READ);
      const laterCard = allSame(later.card, CARD1);
      console.log('  卡色改掉后小白曦：' + fmt(later.card));
      ok(later.card.length > 0 && laterCard.length === 0,
        '颜色表回来后变成新色 ' + CARD1,
        '首拍=' + fmt(later.firstCard) + ' 最终=' + fmt(later.card));
    }

    /**
     * 【最狠的一条：/api/agents 彻底拿不到】
     * 重启冷启动时那次请求不只是慢，还可能没回来（后端还在起、路由还没挂上）。
     * 这时：
     *   · 小鲸仍然必须蓝（CSS 写死，跟网络无关）；
     *   · 小鱼仍然必须 #f0a6a0（同样 CSS 兜底）；
     *   · 自建卡回落默认白 —— 已知降级，显式钉住，免得哪天悄悄变了没人知道。
     */
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(function(){
        var of = window.fetch;
        window.fetch = function (u, o) {
          var url = String((u && u.url) || u || '');
          if (url.indexOf('/api/agents') >= 0 && url.indexOf('/api/agents/') < 0) {
            return Promise.reject(new Error('模拟：重启后这次请求没回来'));
          }
          return of.call(window, u, o);
        };
        window.__agentsBlocked = true;
      })();`,
    });

    /**
     * 断网态要分两档看，判据不同：
     *   ① 本机缓存过颜色（`localStorage['xy_mateColors.v1']`，由 src-ui/bridge.js 写）
     *      → 必须用**缓存那个色**（这里 #ff6b6b），而且不许闪；
     *   ② 全新机器（没缓存）→ 只剩内置表兜底：小鲸内置 #5b9bd5、小白曦内置灰。
     *      小鲸屏幕上仍是 CSS 的 #7aa8e8 蓝（`.whale .role` 写死），所以「小鲸永远蓝」
     *      这条跟有没有缓存无关。
     */
    const CACHE_KEY = 'xy_mateColors.v1';

    await open('断网态·已有缓存');
    await waitPainted(8000);
    await sleep(2000);
    const blocked = await cdp.eval(READ);
    ok(blocked.agentsBlocked === true, '断网档真的断了（/api/agents 被拦住）');
    console.log('  ── 断网态·已有缓存：全部署名与颜色 ──');
    for (const r of blocked.rows) console.log('     ' + r.cls + ' | ' + r.who + ' | ' + r.color);

    ok(blocked.whale.length > 0, '断网态也画出了 .msg.whale 的小鲸（' + blocked.whale.length + ' 条）');
    const bWhaleBad = allSame(blocked.whale, BLUE);
    ok(bWhaleBad.length === 0, '断网态小鲸稳定态仍是蓝的 ' + BLUE, fmt(bWhaleBad));
    const bWhaleFirstBad = allSame(blocked.firstWhale, BLUE);
    ok(bWhaleFirstBad.length === 0,
      '断网态小鲸创建那一拍就是蓝色（异色样本 ' + bWhaleFirstBad.length + '/' + blocked.firstWhale.length + '）',
      fmt(bWhaleFirstBad));
    ok(blocked.xiaoyu.length > 0, '断网态也画出了 .msg.mate 的小鱼（' + blocked.xiaoyu.length + ' 条）');
    const bXyuBad = allSame(blocked.xiaoyu, PINK);
    ok(bXyuBad.length === 0, '断网态小鱼署名仍是 #f0a6a0', fmt(bXyuBad));
    ok(blocked.card.length > 0, '断网态也画出了小白曦（' + blocked.card.length + ' 条）');
    const bCardBad = allSame(blocked.card, CARD1);
    ok(bCardBad.length === 0,
      '断网态自建卡用的是本机缓存的 ' + CARD1 + '（不是内置灰、也不是白）', fmt(bCardBad));
    const bCardFirstBad = allSame(blocked.firstCard, CARD1);
    ok(bCardFirstBad.length === 0,
      '断网 + 有缓存：自建卡创建那一拍就是缓存色，不闪（异色样本 '
        + bCardFirstBad.length + '/' + blocked.firstCard.length + '）', fmt(bCardFirstBad));

    /* 清掉缓存，验「全新机器」：只剩内置表 */
    await cdp.eval(`try { localStorage.removeItem(${JSON.stringify(CACHE_KEY)}); } catch(e){} return 1;`);
    await open('断网态·全新机器');
    await waitPainted(8000);
    await sleep(2000);
    const fresh = await cdp.eval(READ);
    console.log('  ── 断网态·全新机器：全部署名与颜色 ──');
    for (const r of fresh.rows) console.log('     ' + r.cls + ' | ' + r.who + ' | ' + r.color);

    const fWhaleBad = allSame(fresh.whale, BLUE);
    ok(fresh.whale.length > 0 && fWhaleBad.length === 0,
      '无缓存断网：小鲸仍是 CSS 蓝 ' + BLUE, fmt(fWhaleBad));
    const fXyuBad = allSame(fresh.xiaoyu, PINK);
    ok(fresh.xiaoyu.length > 0 && fXyuBad.length === 0,
      '无缓存断网：小鱼仍是 #f0a6a0', fmt(fXyuBad));
    const fCardBad = allSame(fresh.card, GRAY);
    ok(fresh.card.length > 0 && fCardBad.length === 0,
      '无缓存断网：自建卡落在内置灰 ' + GRAY + '（已知降级，钉住不许变成别的怪色）', fmt(fCardBad));

    cdp.close();
  } finally {
    try { await inst.stop(); } catch {}
  }

  console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('探针失败: ' + (e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e));
  process.exit(2);
});
