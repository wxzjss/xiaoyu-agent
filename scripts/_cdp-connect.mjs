/**
 * 【2026-11-13 · 稳定的 CDP 连接助手（站岗专用）】
 *
 * 原来各站岗从仓库根目录的 _t_cdp.mjs 导 `connect` —— 那是把临时工具刀，
 * 并行干活的鱼经常覆写/删它（2026-11-13 当天真被删了一回，七八个站岗集体
 * import 炸）。现在收进 scripts/ 里当共享模块，接口面跟原来一致：
 *
 *   const cdp = await connect({ port, match });   // match = 页面 URL/关键字
 *   await cdp.eval('return 1 + 1');               // 支持 return / await，自动包 IIFE
 *   cdp.close();
 */
import http from 'node:http';

/* 【2026-11-13 修·超时】原来 eval 和 send 都是「发了就等，浏览器不回话就永远挂着」。
 * 站点页面一跳转/崩溃，Runtime.evaluate 根本不会有返回 —— 检查脚本会像死了一样
 * 卡到 run_command 的 15 分钟上限（check-think-dom 实测卡过 300 秒以上，
 * check-enter-send 报「unsettled top-level await」）。现在两条通道都带硬超时，
 * 超时抛错/返回空对象，脚本能继续往下走、如实报红，而不是僵住。 */
const EVAL_TIMEOUT_MS = 30000;
const SEND_TIMEOUT_MS = 20000;

export function connect({ port, match, tries = 20, gapMs = 500 } = {}) {
  /* 【2026-11-13 修·连错页面】原来 match 匹配不上就回落到 pages[0] ——
   * 浏览器刚起来时 pages[0] 常常是 about:blank，检查脚本连上去查什么都 undefined，
   * 报出来像「页面里没有 input」。现在：有 match 就必须匹配上，匹配不上隔 500ms 重试，
   * 重试够了再抛错；只有完全没给 match 才允许回落 pages[0]。 */
  const attempt = (left) => new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:' + port + '/json/list', (r) => {
      let b = '';
      r.on('data', (d) => { b += d; });
      r.on('end', () => {
        try {
          const pages = JSON.parse(b).filter((x) => x.type === 'page');
          let page = null;
          if (match) {
            const key = String(match);
            let portKey = "";
            try { portKey = new URL(key).port; } catch {}
            if (portKey) page = pages.find((x) => String(x.url || "").includes(":" + portKey + "/"));
            page = page || pages.find((x) => String(x.url || "").includes(key));
          }
          if (!page && !match) page = pages[0];
          if (!page) {
            if (left > 1) {
              setTimeout(() => { attempt(left - 1).then(resolve, reject); }, gapMs);
              return;
            }
            return reject(new Error("CDP：没有匹配的页面（match=" + match + "，现有：" + pages.map((x) => x.url).join(" | ") + "）"));
          }
          const ws = new WebSocket(page.webSocketDebuggerUrl);
          let id = 0;
          const timers = new Map();
          const pend = new Map();
          ws.onmessage = (e) => {
            const m = JSON.parse(e.data);
            if (m.id && pend.has(m.id)) {
              const fn = pend.get(m.id);
              pend.delete(m.id);
              const tm = timers.get(m.id);
              if (tm) { clearTimeout(tm); timers.delete(m.id); }
              fn(m);
            }
          };
          ws.onopen = () => resolve({
            eval: (expr) => new Promise((res, rej) => {
              const i = ++id;
              const tm = setTimeout(() => {
                if (pend.has(i)) {
                  pend.delete(i);
                  timers.delete(i);
                  rej(new Error('CDP eval 超时 ' + EVAL_TIMEOUT_MS + 'ms：页面没回话（可能已跳转或崩溃）'));
                }
              }, EVAL_TIMEOUT_MS);
              timers.set(i, tm);
              pend.set(i, (m) => {
                if (m.result && m.result.exceptionDetails) {
                  return rej(new Error(String((m.result.exceptionDetails.exception && m.result.exceptionDetails.exception.description) || m.result.exceptionDetails.text || '').slice(0, 300)));
                }
                res(m.result && m.result.result ? m.result.result.value : undefined);
              });
              /* 【2026-11-13 修】无条件包 IIFE——原来的正则只认「行首 return/await」，
               * 「location.href = ...; return 1;」这种语句+return 形态没包上，
               * 裸 return 直接 Illegal return statement（check-whale-color 探针全炸）。 */
              const wrapped = '(async () => { ' + expr + ' })()';
              ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression: wrapped, awaitPromise: true, returnByValue: true } }));
            }),
            /* 裸 CDP 通道（Page.navigate 这类没有返回值要看的）：发了就走，出错不炸。
             * 超时也只是当「没回话」处理，绝不阻塞脚本。 */
            send: (method, params = {}) => new Promise((res) => {
              const i = ++id;
              const tm = setTimeout(() => {
                if (pend.has(i)) { pend.delete(i); timers.delete(i); res({}); }
              }, SEND_TIMEOUT_MS);
              timers.set(i, tm);
              pend.set(i, (m) => { res(m.result || {}); });
              ws.send(JSON.stringify({ id: i, method, params }));
            }),
            close: () => {
              for (const tm of timers.values()) { try { clearTimeout(tm); } catch {} }
              timers.clear();
              pend.clear();
              ws.close();
            },
          });
          ws.onerror = () => reject(new Error('CDP：ws 连接失败'));
        } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });

  return attempt(tries);
}
