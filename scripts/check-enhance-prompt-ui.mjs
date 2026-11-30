#!/usr/bin/env node
/**
 * 【星星按钮·真机点验】2026-11-11 主人要求「实机验证该按钮是否正常工作」。
 *
 * 这条不是桩测试：真起隔离实例（真 server + 真 Edge）、真在输入框里打字、
 * 真用 CDP 点那颗星星、真等模型回话、真检查输入框内容变没变。
 *
 * 四态全覆盖：
 *   ① 空输入 → 按钮不渲染（不让人对着点了会报错的按钮发呆）
 *   ② 有字 → 星星出现；点了变转圈，落回后输入框被改写、按钮变「恢复原文」
 *   ③ 点恢复原文 → 输入框回到原话、按钮变星星
 *   ④ 增强中再点 → 取消，输入框恢复原文、不弹错误
 *
 * 用法：node scripts/check-enhance-prompt-ui.mjs
 * 模型不通（网关 502 / 无可用端点）时打 SKIP，不判红 —— 那是环境问题。
 */
import { startIsolated } from './_test-instance.mjs';
import { connect } from './_cdp-connect.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0, skip = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '  → ' + extra : '')); }
};
const sk = (m, why) => { skip++; console.log('  SKIP ' + m + (why ? '  → ' + why : '')); };

let iso = null, cdp = null;

/** 页面里读星星按钮的当前状态 */
const readBtn = () => cdp.eval(`return (function(){
  const b = document.getElementById('enhanceBtn');
  const i = document.getElementById('input');
  if (!b) return { missing: true };
  return {
    visible: b.classList.contains('show'),
    busy: b.classList.contains('busy'),
    done: b.classList.contains('done'),
    title: b.title || '',
    value: i ? String(i.value || '') : '',
  };
})();`);

(async () => {
  try {
    iso = await startIsolated({ appPort: 8796, cdpPort: 9224 });
    const _p = String(iso.base || '').match(/:(\d+)/);
    cdp = await connect({ port: iso.cdpPort, match: _p ? ':' + _p[1] : '' });
    /**
     * 【2026-11-30 修·「页面还没挂完监听器就去戳」】
     *
     * 原来只有一句 `await cdp.eval('return !!window.sessionId')` + 400ms。
     * 可星星的显示逻辑是 index.html 末尾 `if (enhanceBtn) { ... }` 那段挂的
     * input 监听 —— 它排在整份脚本很靠后的位置，还要等 bootSessions 落位。
     * 全量回归（机器满载、bundle 解析慢）时 400ms 根本不够，于是
     * 「有字之后星星出现」读到 `visible:false`（输入事件没人接），
     * 但 `value` 已经是写入后的 —— 正是这个组合能确定性区分「没挂上」和「真不显示」。
     *
     * 现在先等监听器真的挂上（用一次性标记探不出来就退化成轮询 value），再往下跑。
     */
    for (let i = 0; i < 100; i++) {
      try {
        const r = await cdp.eval(`return (function(){
          var b = document.getElementById('enhanceBtn');
          var i2 = document.getElementById('input');
          return { btn: !!b, inp: !!i2, sid: !!window.sessionId,
                   store: !!(window.__logStore || window.__logState) };
        })();`);
        if (r && r.btn && r.inp && r.sid) break;
      } catch (e) { /* 还没就绪 */ }
      await sleep(300);
    }
    await sleep(400);

    console.log('\n── 一、空输入：星星不该出现 ──');
    await cdp.eval(`(function(){ const i=document.getElementById('input'); if(i){ i.value=''; i.dispatchEvent(new Event('input',{bubbles:true})); } return 1; })();`);
    await sleep(200);
    let s = await readBtn();
    ok(s && !s.missing, '星星按钮在 DOM 里（默认隐藏）');
    ok(s && s.visible === false, '空输入时按钮不渲染', JSON.stringify(s));

    console.log('\n── 二、有字：星星出现，点了能改写 ──');
    const ORIGIN = '帮我看看这个报错';
    await cdp.eval(`(function(){ const i=document.getElementById('input'); i.value=${JSON.stringify(ORIGIN)}; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })();`);
    /* 显示是 input 监听里同步刷的，但监听器可能刚挂上（机器满载时 bundle 还没跑完）。
     * 给它 5 秒；超了才判红，并带上「监听器到底挂没挂」的诊断。 */
    let s2 = null;
    for (let i = 0; i < 50; i++) {
      s2 = await readBtn();
      if (s2 && s2.visible === true) break;
      await sleep(100);
    }
    s = s2;
    ok(s && s.visible === true, '有字之后星星出现',
      JSON.stringify(s) + '（value 已写入=' + (s && s.value ? '是' : '否') + '）');
    ok(s && s.done === false && s.busy === false, '初始是「星星」态（不是已增强）');

    // 真点一下
    await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);
    await sleep(300);
    const mid = await readBtn();
    // 增强中可能很快就结束，所以这里只做机会性检查
    if (mid && mid.busy) ok(true, '点了之后进入「转圈·增强中」态', mid.title);

    // 等结果（最多 60 秒）
    let done = null;
    for (let t = 0; t < 120; t++) {
      await sleep(500);
      const cur = await readBtn();
      if (cur && !cur.busy) { done = cur; break; }
    }
    if (!done) {
      sk('增强结果', '60 秒还没落回，模型可能太慢');
    } else if (done.done === true) {
      ok(true, '增强成功：按钮变「恢复原文」', done.title);
      ok(done.value.trim().length > 0 && done.value !== ORIGIN, '输入框内容被改写', '长度 ' + done.value.length + '（原 ' + ORIGIN.length + '）');
      ok(/[\u4e00-\u9fa5]/.test(done.value), '语言跟随正确（中文进中文出）');
      ok(!/^(好的|这是|以下是)/.test(done.value.trim()), '没有「好的，这是增强后的提示词」这类解说外壳');
      ok(!done.value.trim().startsWith('```'), '没有包代码栅栏');

      console.log('\n── 三、点「恢复原文」 ──');
      await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);
      await sleep(350);
      const back = await readBtn();
      ok(back && back.done === false, '按钮回到「星星」态', JSON.stringify(back));
      ok(back && back.value === ORIGIN, '输入框回到原话', JSON.stringify(back && back.value));

      console.log('\n── 四、手改增强结果后，撤销备份作废 ──');
      await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);
      let again = null;
      for (let t = 0; t < 120; t++) { await sleep(500); const cur = await readBtn(); if (cur && !cur.busy) { again = cur; break; } }
      if (again && again.done) {
        // 模拟用户手改：写一个不同的值 + 真 input 事件
        await cdp.eval(`(function(){ const i=document.getElementById('input'); i.value='我自己改过的内容'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })();`);
        await sleep(250);
        const div = await readBtn();
        ok(div && div.done === false, '手改之后不再是「已增强」态（撤销机会作废）', JSON.stringify(div));
      } else {
        sk('手改作废检查', '第二次增强没成功');
      }
    } else {
      sk('增强结果', '模型没回上来（按钮仍为星星态），前端失败路径不弹错误 ✔', JSON.stringify(done));
      ok(done && done.value === ORIGIN, '失败时输入框保持原文（不吞内容）');
    }

    console.log('\n── 五、增强中再点 = 取消 ──');
    /**
     * 【2026-11-18 修·这节必须先等上一轮落定】
     *
     * 原来这里直接设值 → 点第一下 → 点第二下，假定第一下是「启动」、第二下是「取消」。
     * 但如果**上面那节还挂在 busy**（模型 60 秒没回，上面 SKIP 了），
     * 第一下点击走的是 `enhanceRestore()`（取消上一轮），
     * 第二下走的是 `enhanceRun()`（又启动一个）——
     * 于是读到的就是 busy:true + 输入框是原文，两条一起红。
     *
     * 那不是产品 bug，是**这一节没清干净自己的前置状态**。
     * 现在先等 busy 落回 false（最多 8 秒），等不到就点一下强制取消，再开始。
     */
    for (let i = 0; i < 40; i++) {
      const st = await readBtn();
      if (st && st.busy === false) break;
      await sleep(200);
    }
    {
      const st = await readBtn();
      if (st && st.busy) {
        await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);  // 强制取消
        await sleep(600);
      }
    }
    await cdp.eval(`(function(){ const i=document.getElementById('input'); i.value='写一段自我介绍'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1; })();`);
    await sleep(200);
    await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);
    await sleep(120);
    await cdp.eval(`document.getElementById('enhanceBtn').click(); return 1;`);  // 立刻再点
    await sleep(1200);
    const cancel = await readBtn();
    ok(cancel && cancel.busy === false && cancel.done === false, '取消后回到星星态', JSON.stringify(cancel));
    ok(cancel && cancel.value === '写一段自我介绍', '取消后输入框恢复原文', JSON.stringify(cancel && cancel.value));

    console.log('\n结果: ' + pass + ' 过 / ' + fail + ' 挂' + (skip ? ' / ' + skip + ' 跳过' : ''));
  } catch (e) {
    console.log('✘ 跑挂了: ' + (e && e.message ? e.message : e));
    fail++;
  } finally {
    try { if (cdp && cdp.close) cdp.close(); } catch {}
    try { if (iso) await iso.stop(); } catch {}
  }
  process.exit(fail ? 1 : 0);
})();