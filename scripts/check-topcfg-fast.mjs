#!/usr/bin/env node
/**
 * 【2026-11-25 加】切会话「卡一下」不许再因为「档位探测」去等上游。
 *
 * 病根（.state/console.log 实锤）：
 *     cfg前 → 顶栏回 = 882ms / 1804ms（切到正在跑的会话）；切到没在跑的只用 68ms
 *     switchLongTask 计数 = 0（主线程一次没卡）→ 不是渲染重，是某个接口真的在等
 * 追下去就是 `/api/session-config` 里 `await detectSessionLevels(ep)`，
 * 它内部真去请求 `${baseURL}/models`，超时 1.5 秒、两层 for 串行，最坏几秒。
 *
 * 修法：档位探测改成**后台跑**，切会话那条路径用 `{ wait: false }` 立刻答本地保底。
 * 这个脚本就是钉住那条：谁把 `wait: false` 去掉、或者让 detectSessionLevels
 * 又变成「无脑 await 上游」，这里当场红。
 *
 * 断言分两层：
 *   ① 行为层 —— 真 import thinking.mjs，拿一个「挂 10 秒不回」的假 fetch 验证
 *       wait:false 必须在几十毫秒内返回（老实现会等 10 秒）
 *   ② 接线层 —— server.mjs 里那条调用必须带 wait:false
 *   ③ 语义层 —— 后台探到的结果必须能被下一次调用用上（不能白探）
 *
 * 用法：node scripts/check-topcfg-fast.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
let pass = 0;
let fail = 0;
const ok = (c, m, extra) => {
  if (c) { pass++; console.log('  OK   ' + m); }
  else { fail++; console.log('  [!!] ' + m + (extra ? '\n       ' + extra : '')); }
};

const thinking = await import(pathToFileURL(path.join(ROOT, 'src', 'thinking.mjs')).href);
const { detectSessionLevels } = thinking;

/* 假 fetch：永远不回（模拟上游中转站挂死）。带一个可以手动放行的口子，
 * 免得测试进程被挂住的 Promise 拖住退出。 */
function makeStuckFetch() {
  let release = null;
  const stuck = () => new Promise((res) => {
    release = () => res({ ok: false, body: { cancel() {} } });
  });
  return { stuck, releaseNow: () => { try { release && release(); } catch {} } };
}

console.log('\n一、行为：wait:false 不许等上游');
{
  const { stuck, releaseNow } = makeStuckFetch();
  const ep = { baseURL: 'https://stuck.example/v1', model: 'm-stuck', apiKey: 'k' };
  const t0 = Date.now();
  const levels = await detectSessionLevels(ep, stuck, { wait: false });
  const ms = Date.now() - t0;
  ok(ms < 200, 'wait:false 在 200ms 内返回（实测 ' + ms + 'ms）',
    '它等了 ' + ms + 'ms —— 说明又变成同步等上游了');
  ok(Array.isArray(levels) && levels.length > 0, '立刻给出了本地保底档位（不是空数组）');
  ok(levels.some((l) => l.id === 'auto'), '兜底档位里含「自动」（本地策略，永远可选）');
  /* 放行那个挂住的假 fetch，让进程能干净退出 */
  releaseNow();
}

console.log('\n二、行为：wait:true 才是「等上游」（保留给需要准信的地方）');
{
  /* 这个用「100ms 才回」的假 fetch，证明 wait:true 确实会等 ——
   * 如果两条路一样快，说明 wait 参数根本没起作用。 */
  const ep = { baseURL: 'https://slow.example/v1', model: 'm-slow', apiKey: 'k' };
  let calls = 0;
  const slow100 = () => { calls++; return new Promise((res) => setTimeout(
    () => res({ ok: false, body: { cancel() {} } }), 100)); };
  const t0 = Date.now();
  await detectSessionLevels(ep, slow100, { wait: true });
  const ms = Date.now() - t0;
  ok(ms >= 90, 'wait:true 真的会等（实测 ' + ms + 'ms ≥ 90ms）', '只等了 ' + ms + 'ms，wait 参数失效了');
  ok(calls >= 1, 'wait:true 确实发起了上游探测（fetch 调用 ' + calls + ' 次）');
}

console.log('\n三、行为：后台探到的结果下一次要能用上（不能白探）');
{
  const ep = { baseURL: 'https://probe.example/v1', model: 'm-probe', apiKey: 'k' };
  let calls = 0;
  const okFetch = () => {
    calls++;
    return Promise.resolve({
      ok: true,
      json: async () => ({ data: [{ id: 'm-probe', supported_reasoning_efforts: ['high'] }] }),
      body: { cancel() {} },
    });
  };
  const first = await detectSessionLevels(ep, okFetch, { wait: false });
  ok(first.length > 2, '第 1 次（还没探到）先给本地全档保底（' + first.length + ' 档）');
  await new Promise((r) => setTimeout(r, 80));       // 等后台探测落地
  const second = await detectSessionLevels(ep, okFetch, { wait: false });
  const ids = second.map((l) => l.id);
  ok(ids.includes('high') && !ids.includes('low'),
    '第 2 次用上了探测结果（只剩 ' + ids.join(',') + '）',
    '还是 ' + ids.join(',') + ' —— 后台探到的结果没被记住');
  ok(calls === 1, '缓存生效，没有重复打上游（fetch 共 ' + calls + ' 次）');
}

console.log('\n四、接线：/api/session-config 那条必须用 wait:false');
{
  const srv = fs.readFileSync(path.join(ROOT, 'src', 'server.mjs'), 'utf8').replace(/\r\n/g, '\n');
  /* 语义分界：从 sessionConfigView 定义开始，到它的结束大括号为止。 */
  const from = srv.indexOf('async function sessionConfigView(');
  ok(from > 0, '找到了 sessionConfigView（它是 /api/session-config 的唯一实现）');
  if (from > 0) {
    const nextFn = srv.indexOf('\n  if (req.method === ', from);
    const seg = nextFn > from ? srv.slice(from, nextFn) : srv.slice(from, from + 4000);
    /* 【2026-12-27 放宽·切换模型时自动测】调用写成三元后，纯字面 { wait:false }
     * 已经不在这句里了（`(opts.probe)?{fresh:true}:{wait:false}`），但语义没变：
     * 切会话（非 probe）仍走快路径、切模型那一刻才等 fresh。两条都要认到，
     * 缺一条都判挂——只有 {fresh:true} 说明把切会话也拖去等上游了；
     * 只有字面 {wait:false} 说明切模型探测那条线被拆了。 */
    ok(/opts\.probe\)\s*\?\s*\{\s*fresh:\s*true\s*\}\s*:\s*\{\s*wait:\s*false\s*\}/.test(seg),
      'sessionConfigView 里带 probe 三元：非 probe 走 { wait: false }、切模型那一刻走 { fresh: true }',
      '没找到 (opts.probe)?{fresh:true}:{wait:false} —— 切会话会等上游，或切模型不再等探测');
    ok(!/await detectSessionLevels\(ep\)\s*[,\n]/.test(seg),
      '没有留下「无参数版」的 await detectSessionLevels(ep)（那就是老的慢路径）');
  }
}

console.log('\n四之二、行为：fresh 强刷（切模型那一刻）—— 在飞复用、探完作废重问');
{
  const ep = { baseURL: 'https://fresh.example/v1', model: 'm-fresh', apiKey: 'k' };
  let calls = 0;
  let answer = ['high'];
  const fetchNow = () => {
    calls++;
    const snap = answer;
    return Promise.resolve({
      ok: true,
      json: async () => ({ data: [{ id: 'm-fresh', supported_reasoning_efforts: snap }] }),
      body: { cancel() {} },
    });
  };
  /* 第 1 趟：wait:false 先给保底并在后台探（answer=['high']） */
  await detectSessionLevels(ep, fetchNow, { wait: false });
  await new Promise((r) => setTimeout(r, 80)); // 等后台落地进缓存
  const cached = (await detectSessionLevels(ep, fetchNow, { wait: false })).map((l) => l.id).join(',');
  ok(cached === 'auto,high', '普通路径吃到了后台已探的结果（' + cached + '）', '拿到 ' + cached);
  const callsAfterCache = calls;
  /* 第 2 趟：fresh —— 上游现在改口答 ['low']，必须重问一次、不能吃缓存 */
  answer = ['low'];
  const freshLevels = (await detectSessionLevels(ep, fetchNow, { fresh: true })).map((l) => l.id).join(',');
  ok(freshLevels === 'auto,low', 'fresh 作废旧缓存、重问上游（' + freshLevels + '）', '拿到 ' + freshLevels + ' —— fresh 没生效');
  ok(calls > callsAfterCache, 'fresh 确实多打了一趟上游（调用 ' + callsAfterCache + ' → ' + calls + ' 次）');
  /* 第 3 趟：fresh 在飞时再来一次 fresh——必须复用同一趟请求、不能并行多打上游 */
  const ep2 = { baseURL: 'https://fresh2.example/v1', model: 'm-fresh2', apiKey: 'k' };
  let calls2 = 0;
  let release = null;
  const slowFetch = () => {
    calls2++;
    return new Promise((res) => {
      release = () => res({
        ok: true,
        json: async () => ({ data: [{ id: 'm-fresh2', supported_reasoning_efforts: ['medium'] }] }),
        body: { cancel() {} },
      });
    });
  };
  const p1 = detectSessionLevels(ep2, slowFetch, { fresh: true });
  await new Promise((r) => setTimeout(r, 20)); // 让第一趟先进去等
  const p2 = detectSessionLevels(ep2, slowFetch, { fresh: true });
  release();
  const [f1, f2] = await Promise.all([p1, p2]);
  const ids1 = f1.map((l) => l.id).join(',');
  const ids2 = f2.map((l) => l.id).join(',');
  ok(ids1 === 'auto,medium' && ids2 === 'auto,medium',
    '并发两次 fresh 都拿到同一趟的结果（' + ids1 + ' / ' + ids2 + '）',
    '两次结果分别是 ' + ids1 + ' / ' + ids2);
  ok(calls2 === 1, '在飞的那趟被复用，没有并行多打上游（fetch 共 ' + calls2 + ' 次）');
}

console.log('\n五、语义：档位表来自本地、不靠网络也能算出来');
{
  const local = thinking.sessionLevelsFor({ baseURL: 'https://any.example/v1', model: 'x' });
  ok(Array.isArray(local) && local.length > 0, 'sessionLevelsFor 不联网也能给出档位（纯本地）');
  ok(local.some((l) => l.id === 'auto'), '本地档位里含「自动」');
  const ds = thinking.sessionLevelsFor({ baseURL: 'https://api.deepseek.com/v1', model: 'deepseek-chat' });
  const dsIds = ds.map((l) => l.id);
  ok(dsIds.includes('off') && !dsIds.includes('low'),
    '官方 deepseek 仍只给 off（不因为提速就骗主人说有强度档）',
    '给成了 ' + dsIds.join(','));
}

console.log('\n────────────');
console.log((fail === 0 ? '全部通过：' : '有失败：') + pass + ' 过 / ' + fail + ' 挂');
process.exit(fail === 0 ? 0 : 1);