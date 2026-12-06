/**
 * check-shrink-refollow.mjs — 「长屏 → 短屏 → 再来内容」还要贴底，但**人在翻历史时不许动他**
 *
 * 主人报过的那一串「最新一条看不见 / 得手动滚一下才回来」里，最难的一条是这个：
 *   · 长会话滚在中间 → 切到一个内容比视口还短的会话（浏览器把 scrollTop 夹到 0）
 *     → 再发一句让内容长过视口 → 屏幕停在顶部（实测收尾后离底 87~119px）。
 * 根因是「贴底」的账被内容长高/收缩 clamp 污染，且我们自己写 scrollTop 的那一发
 * 被误判成「他往上滚了」。
 *
 * 这条检查同时钉**反向**：人真的往上翻的时候，新内容一根手指都不许动 ——
 * 防止有人为了修上面那条，把「跟随」变成「永远拽到底」。
 *
 * 【2026-11-19 重做·断言补前提，别拿「没发生」当「正常」】
 * 老版本有几处假绿风险，这次逐个补：
 *   ① 长屏断言前先确认**夹具文本真的画出来了**（否则「dist>100」可能是别的内容撑的）；
 *   ② 短屏断言前先确认**真的短**（scrollHeight ≤ clientHeight）且**内容换了**；
 *   ③ 回跟断言前先确认**新内容真的出现了**（分段文本在屏上）且内容确实长过视口；
 *   ④ 反向断言前先确认**人真的离底了**（dist 够大）且**新内容真的来了**
 *      —— 否则「位置没变」可能只是「什么都没变」。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const SID_LONG = 'qa-shrink-long';
const SID_SHORT = 'qa-shrink-short';
const SID_SCROLL = 'qa-shrink-scroll';

let pass = 0, fail = 0;
const ok = (n, c, x) => {
  if (c) { pass++; console.log('  OK   ' + n + (x ? '  ' + x : '')); }
  else { fail++; console.log('  FAIL ' + n + (x ? '  ' + x : '')); }
};

/** 造一份真会话文件（服务端 select 认 content / at） */
function sessionMessages(turns) {
  const ts = Date.now();
  const messages = [];
  turns.forEach((t, i) => {
    messages.push({ role: t.role, content: t.content, at: ts + i * 1000 });
  });
  return { messages, ts };
}

function writeSession(dir, sid, turns) {
  const { messages, ts } = sessionMessages(turns);
  writeFileSync(join(dir, sid + '.json'), JSON.stringify({
    id: sid, title: '__qa_' + sid + '__', createdAt: ts, updatedAt: ts, messages, rewinds: [],
  }, null, 2), 'utf8');
}

/**
 * 写盘 + **等服务端真读到这份新内容**，再往下走。
 *
 * 【2026-12-06 修·这条门禁一直是红的，红在它自己的前提上】
 *
 * `src/server.mjs` 的 `getSession` 里有一道**有意为之**的防孤儿缓存闸
 * （`SLACK_MS = 1500`）：磁盘 mtime 只比内存里的 `updatedAt` 晚一点点时，说明
 * 「就是我们自己刚写完」，不许把**正在跑那一轮**手里的对象换掉 —— 换掉的话她的
 * 回复会推到一个孤儿上，收尾时写回磁盘，「她说的话全消失」。
 *
 * 代价是：**外部改会话文件，1.5 秒内的那一次读会被忽略。**
 *
 * 本门禁原来是「写完立刻 select」，正好撞在这道闸上 —— 服务端给回来的还是上一份
 * 两条，于是 ⑥⑦ 挂在「新内容没上屏」。
 *
 * 怎么确认是测试写错、不是产品坏了（MEMORY 第 18 条：判假红前必须先给出机制）：
 * 同一个文件换一个**从没被加载过**的会话 id，10 条一条不少；把两次写盘拉开 5 秒，
 * 同一个 id 也立刻变 10 条。变量只有「距上次写盘多久」，所以是缓存窗口，不是渲染。
 *
 * 处置两条一起上：
 *   ① 写盘前先等过那个窗口（`SLACK_MS` 1.5 秒，留一倍余量）；
 *   ② 写盘后**轮询到服务端条数追上来**为止 —— 将来这道闸改了口径，
 *      这里不会再变成「前提假红」，而是直接把「服务端几条 / 盘上几条」报出来。
 */
const SLACK_WAIT_MS = 3000;
async function pushTurns(dir, sid, turns, cdp) {
  await new Promise((r) => setTimeout(r, SLACK_WAIT_MS));
  writeSession(dir, sid, turns);
  const want = turns.length;
  let got = -1;
  for (let i = 0; i < 100; i++) {
    got = await cdp.eval(`
      var r = await fetch('/api/sessions/select', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ${JSON.stringify(sid)} }),
      }).then(function (x) { return x.json(); });
      return r && r.session && Array.isArray(r.session.turns) ? r.session.turns.length : -1;
    `).catch(() => -1);
    if (got >= want) return got;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('服务端一直没读到新内容：' + sid + ' 期望 ' + want + ' 条，实际 ' + got + ' 条');
}

let iso = null, cdp = null;
try {
  iso = await startIsolated({ appPort: 8873 });
  const dir = join(iso.dataDir, '.state', 'sessions');
  mkdirSync(dir, { recursive: true });

  /* 长会话：30 轮问答，每答 80 字 —— 一定长过视口 */
  const longTurns = [];
  for (let i = 0; i < 30; i++) {
    longTurns.push({ role: 'user', content: 'QA长问' + i });
    longTurns.push({ role: 'assistant', content: 'QA长答' + i + '：' + '字'.repeat(80) });
  }
  writeSession(dir, SID_LONG, longTurns);

  /* 短会话：两句话，比视口矮 */
  writeSession(dir, SID_SHORT, [
    { role: 'user', content: 'QA短问' },
    { role: 'assistant', content: 'QA短答' },
  ]);

  /* 反向场景用的长会话：同样是 30 轮 */
  const scrollTurns = [];
  for (let i = 0; i < 30; i++) {
    scrollTurns.push({ role: 'user', content: 'QA二问' + i });
    scrollTurns.push({ role: 'assistant', content: 'QA二答' + i + '：' + '字'.repeat(80) });
  }
  writeSession(dir, SID_SCROLL, scrollTurns);

  cdp = await connect({ port: iso.cdpPort, match: iso.base });
  await cdp.send('Page.enable', {});

  /**
   * 等一个条件成立。
   *
   * 【别在一次 eval 里长循环】_cdp-connect 的 eval 上限 30 秒，而「等页面画出来」
   * 最坏要 40 秒 —— 把整个等待塞进一个 eval 会被判成超时。现在由 node 侧轮询，
   * 每次 eval 只做一次瞬时判断。
   */
  const waitFor = async (label, probe, tries = 120, gap = 250) => {
    let lastErr = '';
    for (let i = 0; i < tries; i++) {
      try {
        if (await probe()) return true;
      } catch (e) { lastErr = String((e && e.message) || e).slice(0, 160); }
      await new Promise((r) => setTimeout(r, gap));
    }
    throw new Error('等不到：' + label + (lastErr ? '（最后一次报错：' + lastErr + '）' : ''));
  };

  /**
   * 打开某个会话，等它真的画出来。
   *
   * 【为什么要先写 localStorage】页面启动时先认 «这台设备上次看的会话»
   * （`localStorage['mini-agent.sessionId']`），再退到服务端的 lastSessionId ——
   * 三个会话同时在的时候，后写的那个永远抢到屏，`?s=` 根本不参与选择
   * （实测：URL 写 qa-shrink-long，屏上却是 qa-shrink-scroll）。
   * 所以这里走产品自己的记忆键：先记住要看哪个，再刷新。
   */
  let originReady = false;
  /* 超时时用来解释「卡在哪一步」的现场 + 最后一轮探测报错 */
  let lastSnap = null;
  let lastErrDraw = '';
  const openSession = async (sid, visit) => {
    if (!originReady) {
      let why = '';
      if (!(await cdp.nav(new URL('/', iso.base).href, { onFailure: (w) => { why = w; } }))) {
        throw new Error('页面导航没完成（首屏）' + (why ? '：' + why : ''));
      }
      originReady = true;
    }
    await cdp.eval(`
      try { localStorage.setItem('mini-agent.sessionId', ${JSON.stringify(sid)}); } catch (e) {}
      return true;
    `);
    const url = new URL('/', iso.base);
    url.searchParams.set('qaVisit', String(visit));
    /* 【诊断补丁·2026-11-19】原来不带 onFailure，失败只剩一句「导航没完成」，
     * 到底是 Page.enable 超时、Page.navigate 报错、还是等 DOMContentLoaded 卡住（phase）
     * 全都看不见 —— 全量跑时反复红却说不清原因。把 phase + message 带出来。 */
    let why = '';
    /**
     * 【2026-11-24 修·导航超时别一枪判死】
     *
     * 症状：全量里 `qa-shrink-short（Page.navigate: 等待超时）` 偶发红，
     * 而前一条断言（长屏能滚到中间 294px）刚过 —— 页面本身没坏，是导航那一下卡住。
     * 默认 15 秒时限在满载机器上不够（回归跑满时 CPU 被别的门禁占着）。
     *
     * 处置：时限放宽到 45 秒，失败换 qaVisit 再来一次（真重新导航，不是原地干等）。
     * 真坏了会连挂两次，不会掩盖问题。
     */
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (attempt > 1) url.searchParams.set('qaVisit', String(visit) + 'r' + attempt);
      if (await cdp.nav(url.href, { timeout: 45000, onFailure: (w) => { why = w; } })) break;
      if (attempt === 2) throw new Error('页面导航没完成：' + sid + (why ? '（' + why + '）' : ''));
      console.log('  （' + sid + ' 第 ' + attempt + ' 次导航没走完：' + why + '）');
    }
    /* 【2026-12-03 改·不用 waitFor，自己轮询，为的是「超时能带现场」】
     *
     * 原来用 waitFor(...)，它超时自己 throw，把「画出 %sid」这句异常抛出去 ——
     * 我后面写的取证代码**根本执行不到**（这就是「失败了但看不出来」）。
     * 现在自己轮，超时后先抓一次现场再抛，异常里就带着卡在哪一步。
     *
     * 探测保持轻量：每轮只取判据要用的两项（第一版塞 8 个字段，把轮询本身拖成
     * CDP 超时 30000ms，注入验证时红成「探针自己挂了」，本末倒置）。 */
    const okSid = JSON.stringify(sid);
    let drawn = false;
    for (let i = 0; i < 120 && !drawn; i++) {
      try {
        drawn = await cdp.eval(`
          return String(window.sessionId || '') === ${okSid}
            && document.querySelectorAll('#log .msg').length > 0;
        `);
      } catch (e) { lastErrDraw = String((e && e.message) || e).slice(0, 120); }
      if (!drawn) await new Promise((r) => setTimeout(r, 250));
    }
    if (!drawn) {
      lastSnap = await cdp.eval(`
        return {
          sid: String(window.sessionId || ''),
          msgs: document.querySelectorAll('#log .msg').length,
          logKids: (document.getElementById('log') || {}).childElementCount,
          rs: document.readyState,
          hasStore: !!window.__logStore,
          turns: (window.__logState && typeof window.__logState.turns === 'number') ? window.__logState.turns : -1,
          url: location.href,
        };
      `).catch((e) => ({ err: String(e && e.message || e).slice(0, 120) }));
      throw new Error('等不到：画出 ' + sid + '  现场=' + JSON.stringify(lastSnap)
        + (lastErrDraw ? '  最后报错=' + lastErrDraw : ''));
    }
    /* 等布局稳：连续两次 scrollHeight 一致 */
    let last = -1;
    await waitFor('布局稳定', async () => {
      const h = await cdp.eval(`return document.getElementById('log').scrollHeight;`);
      const stable = h > 0 && h === last;
      last = h;
      return stable;
    }, 40, 120);
  };

  const state = () => cdp.eval(`
    var log = document.getElementById('log');
    return {
      st: log.scrollTop, sh: log.scrollHeight, ch: log.clientHeight,
      dist: log.scrollHeight - log.scrollTop - log.clientHeight,
      rows: log.querySelectorAll('.msg').length,
      /* 屏上真的有没有这段文字（断言前提，不靠行数猜） */
      text: String(log.innerText || ''),
    };
  `);

  /* ══ 一：长屏 → 短屏 → 再长 ══════════════════════════════════ */
  console.log('\n── 一、长屏 → 切短屏 → 再来内容 ──');
  await openSession(SID_LONG, 1);
  const longState = await state();
  console.log('  长屏：' + JSON.stringify({ st: longState.st, sh: longState.sh, ch: longState.ch, dist: longState.dist }));

  ok('① 前提：长会话夹具真的画出来了',
    longState.rows > 0 && /QA长答29/.test(longState.text),
    '行数=' + longState.rows);

  /* 【判据注意】页面打开时本来就贴底 —— dist=0 是**正常**的，不是「不能滚」。
   * 「能不能滚」看的是内容比视口高多少：sh - ch > 100 才够格做「滚到中间」这个场景。 */
  ok('② 前提：长会话确实能滚（内容比视口高）',
    longState.sh - longState.ch > 100, '可滚高度=' + (longState.sh - longState.ch) + 'px');

  /* 滚到中间 */
  await cdp.eval(`
    var log = document.getElementById('log');
    log.scrollTop = Math.floor((log.scrollHeight - log.clientHeight) / 2);
    log.dispatchEvent(new Event('scroll'));
    return true;
  `);
  let lastTop = -1;
  await waitFor('滚动落定', async () => {
    const top = await cdp.eval(`return document.getElementById('log').scrollTop;`);
    const stable = top === lastTop;
    lastTop = top;
    return stable;
  }, 30, 100);
  const midState = await state();
  ok('③ 长屏能滚到中间（前提成立）', midState.dist > 100, '离底 ' + midState.dist + 'px');

  /* 切短屏 */
  await openSession(SID_SHORT, 2);
  const shortState = await state();
  console.log('  短屏：' + JSON.stringify({ st: shortState.st, sh: shortState.sh, ch: shortState.ch }));

  ok('④ 前提：短会话确实画出来了（内容换了，不是还挂着上一屏）',
    /QA短问/.test(shortState.text) && !/QA长答29/.test(shortState.text),
    '行数=' + shortState.rows);

  ok('⑤ 短会话内容确实比视口矮',
    shortState.sh <= shortState.ch + 2, shortState.sh + '/' + shortState.ch);

  /* 这个会话里继续来内容，长过视口（模拟她接着说） */
  const moreTurns = [
    { role: 'user', content: 'QA短问' },
    { role: 'assistant', content: 'QA短答' },
  ];
  for (let k = 0; k < 8; k++) moreTurns.push({ role: 'assistant', content: 'QA接着说第' + k + '段：' + '字'.repeat(80) });
  await pushTurns(dir, SID_SHORT, moreTurns, cdp);

  /* 用产品自己的路径把新内容送进屏：页面的「拉历史」入口 */
  await cdp.eval(`
    var r = await fetch('/api/sessions/select', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ${JSON.stringify(SID_SHORT)} }),
    }).then(function (x) { return x.json(); });
    var turns = r && r.session && Array.isArray(r.session.turns) ? r.session.turns : null;
    if (!turns) throw new Error('拉不到历史');
    window.logSetHistory(${JSON.stringify(SID_SHORT)}, turns);
    return true;
  `);

  /* 等新内容真的上屏（等文本出现，不等固定时间） */
  const grew = await waitFor('新内容上屏', () => cdp.eval(`
    return String(document.getElementById('log').innerText || '').indexOf('QA接着说第7段') >= 0;
  `), 80, 100).catch(() => false);
  let lastH = -1;
  await waitFor('布局稳定', async () => {
    const h = await cdp.eval(`return document.getElementById('log').scrollHeight;`);
    const stable = h > 0 && h === lastH;
    lastH = h;
    return stable;
  }, 40, 120).catch(() => false);
  const afterState = await state();

  ok('⑥ 前提：新内容真的上屏了',
    grew && /QA接着说第7段/.test(afterState.text), '出现=' + grew);

  ok('⑦ 前提：加完内容确实长过视口（有得可滚才有「回跟」可言）',
    afterState.sh > afterState.ch + 8, afterState.sh + '/' + afterState.ch);

  ok('⑧ 短屏再来内容 → 自动回到底部（以前停在顶部）',
    afterState.dist <= 8, '离底 ' + afterState.dist + 'px');

  /* ══ 二（反向）：人在翻历史，新内容一根手指都不许动 ════════════ */
  console.log('\n── 二、人在翻历史时不许动他 ──');
  await openSession(SID_SCROLL, 3);

  /* 人往上翻：先派发 wheel（真实意图），再改 scrollTop */
  await cdp.eval(`
    var log = document.getElementById('log');
    log.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }));
    log.scrollTop = 260;
    log.dispatchEvent(new Event('scroll'));
    return true;
  `);
  let lastScrollTop = -1;
  await waitFor('滚动落定', async () => {
    const top = await cdp.eval(`return document.getElementById('log').scrollTop;`);
    const stable = top === lastScrollTop;
    lastScrollTop = top;
    return stable;
  }, 30, 100);
  const before = await state();
  console.log('  翻到：' + JSON.stringify({ st: before.st, dist: before.dist }));

  ok('⑨ 前提：人确实离底了（有「被拽走」的空间）',
    before.dist > 200, '离底 ' + before.dist + 'px');

  /* 同屏追加一段（走产品路径） */
  const appendTurns = scrollTurns.concat([{ role: 'assistant', content: 'QA新来一段：' + '字'.repeat(200) }]);
  await pushTurns(dir, SID_SCROLL, appendTurns, cdp);
  await cdp.eval(`
    var r = await fetch('/api/sessions/select', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: ${JSON.stringify(SID_SCROLL)} }),
    }).then(function (x) { return x.json(); });
    var turns = r && r.session && Array.isArray(r.session.turns) ? r.session.turns : null;
    if (!turns) throw new Error('拉不到历史');
    window.logSetHistory(${JSON.stringify(SID_SCROLL)}, turns);
    return true;
  `);
  const arrived = await waitFor('新内容上屏', () => cdp.eval(`
    return String(document.getElementById('log').innerText || '').indexOf('QA新来一段') >= 0;
  `), 80, 100).catch(() => false);
  let lastH2 = -1;
  await waitFor('布局稳定', async () => {
    const h = await cdp.eval(`return document.getElementById('log').scrollHeight;`);
    const stable = h > 0 && h === lastH2;
    lastH2 = h;
    return stable;
  }, 40, 120).catch(() => false);
  const after = await state();

  ok('⑩ 前提：新内容真的来了（不是「什么都没变」）',
    arrived && /QA新来一段/.test(after.text), '出现=' + arrived);

  ok('⑪ 人往上翻之后，新内容不抢他的位置（st 没被拽到底）',
    Math.abs(after.st - before.st) <= 8,
    '翻到 st=' + before.st + ' → 新内容后 st=' + after.st);

  console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
} catch (e) {
  fail++;
  console.log('  FAIL 探针本身没跑通：' + String((e && e.message) || e).slice(0, 300));
  console.log('\n' + pass + ' 过 / ' + fail + ' 挂');
} finally {
  try { cdp && cdp.close(); } catch {}
  try { iso && await iso.stop(); } catch {}
}
process.exit(fail ? 1 : 0);