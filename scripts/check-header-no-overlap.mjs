#!/usr/bin/env node
/**
 * 守卫：顶栏那排按钮，任意窗口宽度下**不许互相压住**，也**不许被挤到视口外**。
 *
 * 【这条钉的现场（2026-12-06）】
 *
 * 主人要求「给左上角模型切换与思考强度按钮搞顶栏同款 hover」，我改 CSS 时顺手
 * 想确认它们真能被 hover 到 —— 结果实测抓到鼠标停在【当前思考强度】上，
 * `elementFromPoint` 命中的却是 `#openSessions`。截图里那颗按钮整颗被
 * 【会话】压住，只露出「自动」两个字，**在这段宽度里根本点不动**。
 *
 * 机制：`.topCfg` 是 `flex: 0 1 auto` 允许缩，被压到 85px；而里面两个 .cfgBox
 * 各有 `min-width: 96px` 硬下限 —— flex 子项不会缩到自己 min-width 以下，
 * 于是子项撑破父盒**溢出**，正好糊在后面那颗按钮上。
 * 基线实测重叠区间 **740~860px**（由本脚本的宽度矩阵直接覆盖，见下面 WIDTHS）。
 *
 * 【为什么这条必须盯"能不能点"，不能只盯"有没有重叠"】
 *
 * 我第一版修法只给 `.topCfg` 加 min-width（96+96+8=200）。重叠确实没了，
 * 但 header 总需求从 740 涨到 **849px** —— 740~840px 窗口装不下，
 * 右侧【设置】【模型】被顶出视口。**等于把「思考强度点不到」换成了
 * 「设置/模型点不到」**，overlap 判据全绿，改了个更糟的。
 * 所以这里的断言是四条一起看：重叠 / 溢出 / 出视口 / 中心点可点。
 *
 * 【这条不许锁死的】
 *
 * 具体断点写多少、按钮内距收多少，都是排版手段，主人随时能调。
 * 这里只认「任何宽度下都点得到」这个结果 —— 手段换了照样绿。
 *
 * 用法：node scripts/check-header-no-overlap.mjs
 */
import { startIsolated, waitPageHome } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m + (extra ? '   ' + extra : '')); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '  → ' + extra : '')); }
};

/**
 * 每个宽度查四件事。
 *
 * 「可点」的判据是 `elementFromPoint(中心)` 命中自己或自己的后代 ——
 * 不能只用 rect 不重叠去近似：`pointer-events`、`opacity`、被兄弟元素盖住
 * 这几种情况 rect 都看不出来，只有真的去"点"一下才知道。
 */
const MEASURE = `
  var vw = window.innerWidth;
  var cfg = document.querySelector('.topCfg');
  if (!cfg) return { err: 'no-topCfg' };
  var cfgR = cfg.getBoundingClientRect();

  /* ① 子项是否溢出父盒 */
  var kids = Array.prototype.map.call(cfg.children, function (el) {
    var r = el.getBoundingClientRect();
    return { id: el.id, l: r.left, r: r.right, w: r.width };
  });
  var kidMaxR = kids.length ? Math.max.apply(null, kids.map(function (k) { return k.r; })) : cfgR.right;
  var overflow = Math.round(kidMaxR - cfgR.right);

  /* ② 顶栏所有按钮：重叠 / 出视口 / 中心点可点 */
  var btns = Array.prototype.map.call(document.querySelectorAll('header button'), function (el) {
    var r = el.getBoundingClientRect();
    /* display:none / 零面积的（比如隐藏的功能钮）不算进去，它们本来就不该被点 */
    if (r.width < 1 || r.height < 1) return null;
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    var hit = document.elementFromPoint(cx, cy);
    return {
      id: el.id || (String(el.className).split(' ')[0] || el.tagName),
      l: r.left, r: r.right, w: r.width, t: r.top, b: r.bottom,
      off: (r.right > vw + 1) || (r.left < -1),
      clickable: !!hit && (hit === el || el.contains(hit)),
      hitBy: hit ? (hit.id || String(hit.className).split(' ')[0] || hit.tagName) : 'null',
      parent: el.parentElement ? el.parentElement.className : '',
    };
  }).filter(Boolean);

  /* ③ 按钮互相重叠：必须**横向和纵向都交叠**才算。
   * 【踩过】第一版只比横向区间，手机断点（≤720px header 改 flex-wrap:wrap）
   * 会把按钮折成上下两行 —— 上下两行的按钮横向当然撞在一起，于是满屏假红。
   * 假红比不报更坏：它会让人去改本来没坏的东西。 */
  var overlaps = [];
  for (var i = 0; i < btns.length; i++) {
    for (var j = i + 1; j < btns.length; j++) {
      var a = btns[i], b = btns[j];
      if (a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1) {
        overlaps.push(a.id + '×' + b.id);
      }
    }
  }

  return {
    vw: vw, overflow: overflow,
    cfgW: Math.round(cfgR.width),
    kids: kids.map(function (k) { return k.id + ':' + Math.round(k.w); }),
    overlaps: overlaps,
    clipped: btns.filter(function (b) { return b.off; }).map(function (b) { return b.id; }),
    unclickable: btns.filter(function (b) { return !b.off && !b.clickable; })
      .map(function (b) { return b.id + '(被' + b.hitBy + '盖住)'; }),
    docSW: document.documentElement.scrollWidth,
  };
`;

const iso = await startIsolated();
const cdp = await connect({ port: iso.cdpPort });
await waitPageHome(cdp, { label: 'header-overlap' });

/* 宽度矩阵：桌面三档 + 断点两侧密扫（901~919 是收紧断点刚失效那一段，
 * 最容易漏 —— 第一版就只扫了 920 和 900，把中间整段跳过去了）
 * + 重叠区间逐 10px + 手机断点两侧。720 以下 header 改 flex-wrap:wrap，单独看。 */
const WIDTHS = [
  1600, 1440, 1280, 1100, 1024, 1000, 980, 960, 940, 930, 925, 920,
  919, 915, 910, 905, 901, 900,
  890, 880, 870, 860, 850, 840, 830, 820, 810, 800,
  790, 780, 770, 760, 750, 745, 740, 735, 730, 725, 721,
  720, 700, 680, 600, 480, 390,
];

const bad = [];
const knownWho = [];
console.log('宽度   .topCfg  子项溢出  重叠 / 出视口 / 点不到');
for (const w of WIDTHS) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: w, height: 800, deviceScaleFactor: 1, mobile: false,
  });
  await sleep(200);
  const m = await cdp.eval(MEASURE);
  if (m.err) { bad.push(w + 'px 拿不到 .topCfg'); continue; }

  /* 判据三条：
   *   A 子项溢出父盒 —— 溢出就是"漏到别人身上"的前兆（允许 1px 取整误差）
   *   B 按钮互相重叠 —— 横向+纵向都交叠
   *   C 出视口 / 中心点点不到 —— 最终危害，这条最硬
   *
   * 【C 里要排除「被 #whoRail 浮层盖住」这一种】
   *
   * 实测（基线对照，见文件头）：≤720px 手机折行后，左边那列 44px 的「屋里的人」
   * 圆牌（#whoRail，position:fixed top:54px）会压住顶栏第二排的某一颗按钮 ——
   * **基线就这样，不是这次改出来的**，它属于「手机端浮层压顶栏」这个独立问题
   * （那一段 CSS 里已经为 #idBadge/#agentChip 逐颗让过位置，是另一笔账）。
   * 本门禁只负责「顶栏这排按钮自己不许互相压」，所以把它单列成一类
   * **记为已知**、不判红，但**照打出来** —— 免得真有人以为窄屏完全没事。
   * 排除条件写得窄：只有「盖它的是 whoRail 里的元素」才放过，别的一概不放过。 */
  const whoCovered = m.unclickable.filter((s) => /\(被whoBtn盖住\)/.test(s));
  const realUnclickable = m.unclickable.filter((s) => !/\(被whoBtn盖住\)/.test(s));

  const probs = [];
  if (m.overflow > 1) probs.push('子项溢出' + m.overflow + 'px');
  if (m.overlaps.length) probs.push('重叠:' + m.overlaps.join(','));
  if (m.clipped.length) probs.push('出视口:' + m.clipped.join(','));
  if (realUnclickable.length) probs.push('点不到:' + realUnclickable.join(','));
  if (m.docSW > m.vw + 1) probs.push('整页横向溢出' + (m.docSW - m.vw) + 'px');

  const known = whoCovered.length ? '  (已知·whoRail浮层盖住: ' + whoCovered.join(',') + ')' : '';
  const flag = (probs.length ? '  ← ' + probs.join(' | ') : '') + known;
  console.log(`${String(w).padEnd(5)}  ${String(m.cfgW).padEnd(7)} ${String(m.overflow).padEnd(8)} ` +
    `${m.overlaps.length ? m.overlaps.join(',') : '无'}${flag}`);
  if (probs.length) bad.push(w + 'px: ' + probs.join(' | '));
  if (whoCovered.length) knownWho.push(w + 'px: ' + whoCovered.join(','));
}

await cdp.send('Emulation.clearDeviceMetricsOverride');

console.log('');
ok(bad.length === 0, WIDTHS.length + ' 个宽度下顶栏按钮均不重叠、不出视口、都点得到',
  bad.length ? '\n       ' + bad.join('\n       ') : '');
/* 已知项照打出来，别让它悄悄消失 —— 但也别混进失败数里。 */
if (knownWho.length) {
  console.log('\n  [已知·不在本门禁范围] ≤720px 手机折行后 #whoRail 圆牌浮层压住第二排按钮：');
  knownWho.forEach((l) => console.log('    · ' + l));
  console.log('    （基线一致，属「手机端浮层压顶栏」另一笔账；本门禁只管顶栏内互压）');
}

/* 第二段：静态兜底 —— 防止有人把整段窄窗规则删了，而上面恰好漏扫到那个宽度。
 * 这条只看"有没有做窄窗收口"，不锁具体断点数字（主人随时能改排版）。 */
{
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const ROOT = pathMod.resolve(import.meta.dirname, '..');
  const html = fsMod.readFileSync(pathMod.join(ROOT, 'public', 'index.html'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\r\n/g, '\n');

  /* 危害：min-width 给子项定了下限，父盒没定 → 一定溢出。
   * 所以要么父盒也算了下限，要么有窄窗 media 把两边的下限一起收。 */
  const hasKidFloor = /\.topCfg\s+\.cfgBox\s*\{[^}]*min-width/.test(html);
  const hasNarrowFix = /@media\s*\(max-width:\s*9\d\dpx\)[\s\S]{0,900}?\.topCfg\s+\.cfgBox\s*\{[^}]*min-width/.test(html);
  ok(!hasKidFloor || hasNarrowFix,
    '子项有 min-width 下限时，窄窗一定配套收口（否则必然溢出叠到别人身上）',
    '有 .topCfg .cfgBox 的 min-width，却找不到窄窗里把它一起收掉的规则');

  /* 【2026-12-06 补·这条是运行时抓不到的那一半】
   *
   * 注入验证实锤：把窄窗里那条 `header .topCfg { min-width: calc(...) }` 删掉，
   * 721~900 的运行时检查**照样全绿** —— 因为收口之后 header 在这个区间本来就
   * 装得下，父盒压根没被压到下限，危险暂时不显形。
   * 可这是实打实的隐患：子项有 72px 下限、父盒下限是 0（第 132 行那条），
   * 一旦窗口再窄一点、或者谁多加一颗按钮，父盒就又能被压穿 → 子项溢出 → 糊别人身上。
   *
   * 所以这条必须在**静态**上查：同一个窄窗 media 段里，
   * 只要给了 .cfgBox 的 min-width，就必须同时给 .topCfg 的 min-width。
   * 不锁数值（72/6 这种主人随时能改），只查"两个下限是不是配套存在"。 */
  const mediaBlocks = html.match(/@media\s*\(max-width:[^{]*\)[^{]*\{[\s\S]*?\n\s{0,4}\}/g) || [];
  let paired = true, pairsSeen = 0;
  for (const blk of mediaBlocks) {
    const kidFloor = /\.topCfg\s+\.cfgBox\s*\{[^}]*min-width/.test(blk);
    if (!kidFloor) continue;
    pairsSeen++;
    const parentFloor = /header\s+\.topCfg\s*\{[^}]*min-width\s*:\s*(?!0\b)[^;}]+/.test(blk);
    if (!parentFloor) {
      paired = false;
      console.log('  [!!] 有一段给了 .cfgBox 的 min-width，却没给 .topCfg 配套下限');
    }
  }
  ok(pairsSeen > 0, '至少找到一段真的给配置钮收口的窄窗媒体查询（否则下面那条测的是空气）');
  ok(paired,
    '每段收 .cfgBox 下限的窄窗里，.topCfg 的下限都配套给了（防父盒被压穿）',
    '有 .cfgBox 的 min-width 却没有 header .topCfg 的 min-width —— 父盒还能被压到 0');
}

console.log('\n────────────');
console.log((fail === 0 ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
await iso.stop().catch((e) => console.warn('收尾清理失败（不算产品问题）：' + e.message));
process.exit(fail === 0 ? 0 : 1);