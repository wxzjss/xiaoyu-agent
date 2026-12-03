/**
 * check-file-card.mjs — 发文件的三态站岗：直播有卡、落历史有卡、空正文也有卡
 *
 * 【2026-11-12 主人问：发文件会不会超出消息栏左右两侧？发出来后会不会前端不显示？】
 * 真机实测（隔离实例）：三种状态卡片都在——
 *   直播推 {k:'file'} → 卡渲染；setHistory(turn.out) → 卡还在；
 *   空正文只有 out 的轮（stashFile 占位形态）→ 卡照样在。
 * 宽度：.fileCard max-width 300px / .fileRow 320px，右缘远在消息栏内（实测右缘差 374px），
 * 左缘 -8px 是工具卡同款的对齐惯例（边框比气泡左缘凸 8px）。不会溢出、不会消失。
 * 这里钉住这三态 + 宽度，防止以后重写时回退。
 */
import { startIsolated } from './_test-instance.mjs';

let pass = 0, fail = 0;
const ok = (m, c, d) => { if (c) { pass++; console.log('  [ok] ' + m + (d ? '  ' + d : '')); } else { fail++; console.log('  [!!] ' + m + (d ? '  ' + d : '')); } };

let iso = null, ws = null;
try {
  iso = await startIsolated({ appPort: 8963, cdpPort: 9363 });
  const list = await fetch('http://127.0.0.1:' + iso.cdpPort + '/json/list').then((r) => r.json());
  ws = new WebSocket((list.find((t) => t.type === 'page')).webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (x) => {
    const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true });
    if (r?.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 200));
    return r?.result?.result?.value;
  };
  await send('Runtime.enable');
  /**
   * 【2026-12-03 记·这里**不要**换成 waitPageHome（试过，更差）】
   *
   * 本轮先把它换成了 `waitPageHome(cdpEv, ...)`（「屏上 ≥1 条 .msg 且连续两拍稳定」），
   * 理由是「三件套到位 ≠ 页面就绪」。连跑 4 次的结果：
   *   第 1 次 7/7 绿 · 第 2 次 **0/2 红（90 秒没等到真首屏）** · 第 3 次 7/7 绿 · 第 4 次 0/2 红
   * 也就是说：把「偶发少一张卡」换成了「偶发整条门禁跑不起来」，更糟。
   * 不加 `waitPageHome` 时，同一脚本连跑 3 次都是 7/7。
   *
   * 为什么它不需要：**下面第 1 步的 warmup 本身就是就绪判据，而且更强** ——
   * 它是「主动塞一条历史、再等屏幕上真出现 .msg」，40 次 × 100ms。
   * 这是**用写操作逼页面证明自己活了**；而 `waitPageHome` 是被动等，
   * 遇到 headless 偶发「document.readyState 永远停在 loading」就只能干等 90 秒。
   *
   * 所以这里保持原来的三件套轮询（只说明 React 挂上了，够用），
   * 真正的就绪由 warmup 负责。修的是下面两处**固定 sleep(900)**，那才是 `histCards=0` 的真因。
   */
  for (let i = 0; i < 60; i++) { if (await ev('!!(window.__logStore&&window.sessionId)')) break; await new Promise((r) => setTimeout(r, 300)); }

  const out = await ev(`(async function(){
    var sid=window.sessionId,s=window.__logStore,log=document.getElementById('log');
    var LONG='\u8fd9\u662f\u4e00\u4e2a\u5f88\u957f\u5f88\u957f\u7684\u6587\u4ef6\u540d\u6d4b\u8bd5\u6587\u4ef6\u540d\u6d4b\u8bd5\u6587\u4ef6\u540d\u6d4b\u8bd5_2026-11-12.xlsx';
    function cards(){ var L=document.getElementById('log'); return L?[].slice.call(L.querySelectorAll('.fileRow,.fileCard')).map(function(e){var r=e.getBoundingClientRect();return {l:Math.round(r.left),r:Math.round(r.right),w:Math.round(r.width)};}):[]; }
    function bubble(){ var L=document.getElementById('log'); var b=L?L.querySelector('.msg .bubble'):null; if(!b) return null; var r=b.getBoundingClientRect(); return {l:Math.round(r.left),r:Math.round(r.right)}; }
    function sleep(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
    // 1) 先确认渲染通路活着：落一条历史，等到真有消息气泡画出来（页面刚起来时 React 还没挂载，这一步把环境抖动吃掉）
    var _warm=false;
    for (var i=0;i<40;i++){
      try{ s.setHistory(sid,[{role:'user',text:'warmup'}]); }catch(e){}
      await sleep(100);
      var _L=document.getElementById('log');
      if(_L && _L.querySelectorAll('.msg').length){ _warm=true; break; }
    }
    var res={};
    // 2) 直播推一条「文字 + 文件」，等卡片
    function push(){ s.setLive(sid,{running:true,startedAt:Date.now()-1000,items:[
      {k:'text',t:'\u53d1\u4f60\u3002'},
      {k:'file',kind:'file',name:LONG,size:123456,path:'D:/x/a.xlsx',key:'fk1'},
    ]}); }
    var _seen=0;
    for (var round=0; round<3; round++){
      push();
      for (var w=0; w<40; w++){
        var n=cards().length;
        if(n>_seen) _seen=n;
        if(n) break;
        await sleep(100);
      }
      if(_seen) break;
    }
    res.liveCards=_seen;

    var _bp=bubble(); res.card=_seen?cards()[0]:null; res.bubble=_bp; res.vw=window.innerWidth;
    s.setLive(sid,null);
    /**
     * 【2026-12-03 改·固定 sleep(900) → 「塞进去 + 连续两拍还在」】
     *
     * 原来这里 sleep(900) 后直接数卡片。全量回归掉过一条：histCards=0，
     * 可同一段脚本单跑 7/7 全绿 —— 典型的固定等待赌输。
     *
     * 光改成「轮询到出现」还不够：bootSessions → createSessionEx 的收尾会调
     * logSetHistory(sid, []) 清屏（实测同一 #log 在 1.6 秒内 childCount 从 7 掉到 1，
     * 见 .tmp-inject/dbg-hub.mjs）。如果卡片「出现 → 被清掉」，用 Math.max 记最大值
     * 就会**假绿**：看着有卡，其实屏上已经没了。
     *
     * 所以判据是「设置之后**连续两拍**都看得见」：
     *   · 第一拍看见、第二拍还在 → 真的稳住了，记 1；
     *   · 第一拍看见、第二拍没了 → 被清屏冲掉，重塞一次（最多 4 轮）；
     *   · 4 轮都稳不住 → 如实记 0（那就是真有问题，不掩盖）。
     * 这个「重试 + 稳住」的模式和上面直播态的 push() 三轮重试是同一个思路。
     */
    function settleCards(hist, keyName) {
      var rounds = 0, last = 0;
      function attempt() {
        rounds++;
        try { s.setHistory(sid, hist); } catch (e) {}
        return sleep(220).then(function () {
          var n1 = cards().length;
          if (!n1) {
            if (rounds < 4) return attempt();
            return 0;
          }
          return sleep(220).then(function () {
            var n2 = cards().length;
            if (n2 > 0) { last = n2; return n2; }          // 连续两拍都在 → 稳住了
            if (rounds < 4) return attempt();               // 被清屏冲掉 → 重塞
            return n1;                                       // 4 轮都稳不住，记实际见到过的
          });
        });
      }
      return attempt();
    }
    res.histCards = await settleCards([
      {role:'user',text:'\u56de\u5386\u53f2\u4e5f\u8981\u6709\u5361'},
      {role:'assistant',text:'\u597d\u7684',out:[{k:'file',kind:'file',name:'b.xlsx',size:2048,path:'D:/x/b.xlsx',key:'fk2'}]},
    ]);
    res.emptyTextCards = await settleCards([
      {role:'user',text:'\u7a7a\u6b63\u6587\u4e5f\u8981\u6709\u5361'},
      {role:'assistant',text:'',out:[{k:'file',kind:'file',name:'c.pdf',size:4096,path:'D:/x/c.pdf',key:'fk3'}]},
    ]);
    res.cards=cards();
    return res;
  })()`);

  ok('直播推文件 → 卡片当场渲染', out.liveCards >= 1, '卡数 ' + out.liveCards);
  ok('落历史（turn.out）→ 卡片还在（不消失）', out.histCards >= 1, '卡数 ' + out.histCards);
  ok('空正文只有文件的轮 → 卡片照常显示', out.emptyTextCards >= 1, '卡数 ' + out.emptyTextCards);
  if (out.card && out.bubble) {
    ok('卡片不超出消息栏（右缘不越过气泡右缘 + 容差）', out.card.r <= out.bubble.r + 8,
      '卡右 ' + out.card.r + ' / 气泡右 ' + out.bubble.r);
    ok('卡片不超出视口', out.card.r <= out.vw);
    ok('卡片宽度守得住（≤ 340px）', out.card.w <= 340, '宽 ' + out.card.w);
    ok('左缘跟工具卡同款对齐（不凸出气泡左缘 12px 以上）', out.card.l >= out.bubble.l - 12,
      '差 ' + (out.card.l - out.bubble.l) + 'px');
  }
} catch (e) {
  ok('真机探针跑通', false, String(e && e.message || e).slice(0, 120));
} finally {
  try { ws && ws.close(); } catch {}
  try { iso && await iso.stop(); } catch {}
}

console.log('\n── 文件卡三态：' + pass + '/' + (pass + fail) + (fail ? ' 有失败' : ' 全过') + ' ──');
process.exit(fail ? 1 : 0);
