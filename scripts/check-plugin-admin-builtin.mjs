#!/usr/bin/env node
/**
 * 门禁：插件页【管理员权限】卡必须归在【系统自带】组内（#800 主人令）
 *
 * 为什么单独一条：管理员卡是 adminPaintInto() 异步现插的（不在 featRows /
 * featApPlugins 里），归组只看它插进 DOM 的位置。1.1.109 那版只在「还没有
 * 任何组标题」时补一张系统标题再 append 到末尾——列表有【自己加的】组时
 * 卡实际落在自己加的组尾（隔离实例 DOM 实测：Blender/StudioTwin/Sculta
 * 之后）。本门禁起隔离实例真开插件页，沿 DOM 顺序断言：管理员卡之前
 * 最近的组标题是「系统自带」，且卡在该组内（下一个组标题之前）。
 *
 * 注入验法（红→绿留痕）：把 public/index.html 里 adminPaintInto 的插入位
 * 改回 `list.appendChild(card)`（或把锚点分支改成恒走 else）→ 本门禁红；
 * 恢复 → 绿。执行期把退出码写进结尾一行。
 *
 * 用法：node scripts/qa-run-isolated.mjs scripts/check-plugin-admin-builtin.mjs
 *      或直接 node scripts/check-plugin-admin-builtin.mjs（自带起隔离实例）
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  [ok] ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '  → ' + extra : '')); }
};

let iso = null, cdp = null;
try {
  iso = await startIsolated({ appPort: 8798 });
  const m = String(iso.base || '').match(/:(\d+)/);
  cdp = await connect({ port: iso.cdpPort, match: m ? ':' + m[1] : '' });
  for (let i = 0; i < 120; i++) {
    try {
      const r = await cdp.eval(`return (function(){
        var b = document.getElementById('openFeatures');
        return { sid: !!window.sessionId, btn: !!b };
      })();`);
      if (r && r.sid && r.btn) break;
    } catch { /* 未就绪 */ }
    await sleep(300);
  }
  await cdp.eval(`(function(){ var b=document.getElementById('openFeatures'); if(b) b.click(); return !!b; })();`);

  /* 等管理员卡插入 + 读 DOM 归属：沿 featList 子序列往前找最近组标题 */
  let got = null;
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try {
      got = await cdp.eval(`return (function(){
        var list = document.getElementById('featList');
        if (!list) return null;
        var kids = Array.prototype.slice.call(list.children);
        var cardIdx = -1;
        for (var i = 0; i < kids.length; i++) {
          if (kids[i].dataset && kids[i].dataset.adminCard) { cardIdx = i; break; }
        }
        if (cardIdx < 0) return { missing: true, n: kids.length };
        var group = '';
        for (var j = cardIdx - 1; j >= 0; j--) {
          if (kids[j].classList.contains('featGroupHead')) { group = kids[j].textContent.trim(); break; }
        }
        var nextGroup = '';
        for (var k = cardIdx + 1; k < kids.length; k++) {
          if (kids[k].classList.contains('featGroupHead')) { nextGroup = kids[k].textContent.trim(); break; }
        }
        var name = '';
        var sp = kids[cardIdx].querySelector('.featName span');
        if (sp) name = sp.textContent.trim();
        var heads = kids.filter(function(el){ return el.classList.contains('featGroupHead'); })
          .map(function(el){ return el.textContent.trim(); });
        var rows = kids.filter(function(el){ return el.classList.contains('featRow'); }).length;
        return { missing: false, group: group, nextGroup: nextGroup, name: name, heads: heads, rows: rows };
      })();`);
      if (got && !got.missing) break;
    } catch { /* 未就绪 */ }
  }
  ok(!!got && !got.missing, '管理员权限卡已画进插件页列表', JSON.stringify(got));
  if (got && !got.missing) {
    ok(got.name === '管理员权限', '卡名是「管理员权限」', 'name=' + got.name);
    ok(got.group === '系统自带', '管理员卡归属组 = 系统自带', 'group=' + JSON.stringify(got.group) + ' heads=' + JSON.stringify(got.heads));
    /* nextGroup=自己加的 只表示卡是系统组最后一张（其后紧跟下一个组标题），
     * 判据以「往前找最近组标题」为准（上一条）；这里只核它排在系统组内：
     * 卡之后若还有卡，必须仍在下一个组标题前——用 group 已断言，不重复判。 */
    ok(got.group === '系统自带' && got.nextGroup !== got.group || got.nextGroup === '', '管理员卡位于系统自带组区间内（组标题之后、下一组标题之前）', 'group=' + JSON.stringify(got.group) + ' nextGroup=' + JSON.stringify(got.nextGroup));
    ok(got.heads.includes('系统自带'), '列表里有【系统自带】组标题', JSON.stringify(got.heads));
    ok(got.rows >= 2, '其余插件卡不回归（列表还有别的卡）', 'rows=' + got.rows);
  }
} catch (e) {
  fail++;
  console.log('  [!!] 起隔离实例/页面断言异常：' + (e && e.message ? e.message : e));
} finally {
  try { if (cdp) await cdp.close?.(); } catch {}
  try { if (iso) await iso.stop(); } catch (e) { console.error('stop 失败：' + (e && e.message ? e.message : e)); }
}
console.log('── 插件页管理员归组：' + pass + ' 过 / ' + fail + ' 红 ──');
process.exitCode = fail ? 1 : 0;
console.log('EXIT=' + process.exitCode);
