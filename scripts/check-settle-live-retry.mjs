#!/usr/bin/env node
/**
 * check-settle-live-retry.mjs — 【1.1.140】电脑版「发第二条消息，上一轮回复+工具链整段消失，
 * 刷新才恢复」门禁。
 *
 * 根因：服务端发完 done 还要 saveSession 才摘运行登记（runningTurns），晚几百毫秒。
 *   · runTurn finally 的 settleFromHistory / done 后 16ms 的 nudgeLive 撞上 running:true
 *     → 旧 settleLiveHistory 直接 return false 不再重试；
 *   · done 后 [250,800,1800] 轮询只在「还在跑」时 attachLive，看到「已结束」什么都不做；
 *   · scheduleSendingRecheck 巡检看到没在跑也只放灯不放账。
 *   于是第一轮只活在直播快照里（turns 里没有），发第二条消息一换 live → 上一轮整段消失。
 *
 * 守四层：
 *   ① settleLiveHistory 对 running:true 短重试等摘登记；
 *   ② done 轮询看到 running:false 且还挂着 live → 补 settleLiveHistory；
 *   ③ scheduleSendingRecheck 看到没在跑却还挂着 live → 兜底对账；
 *   ④ 发新消息前 absorbStaleLiveIntoHistory 把残留的上一轮直播快照吸回历史。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const chat = fs.readFileSync(path.join(ROOT, 'public/ui/chat.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  → ' + extra : '')); }
};

ok(chat.includes('if (!ended || ended.running !== false) {')
  && chat.includes('const _waits = [200, 350, 600, 900, 1400];')
  && chat.includes('if (ended && ended.running === false) break;'),
  '① settleLiveHistory 对 running:true 短重试等摘登记');

const doneArea = html.slice(html.indexOf('if (_j && _j.running) { try { attachLive(sidDone); } catch {} return; }'),
  html.indexOf('if (_j && _j.running) { try { attachLive(sidDone); } catch {} return; }') + 900);
ok(doneArea.includes('if (_j && _j.running === false)') && doneArea.includes('settleLiveHistory(sidDone, _j)'),
  '② done 后轮询看到 running:false 补 settleLiveHistory');

const recheckArea = html.slice(html.indexOf('if (!still && fetched) {'), html.indexOf('if (!still && fetched) {') + 500);
ok(recheckArea.includes('window.settleLiveHistory(_sid)') && recheckArea.includes('_stRe.live'),
  '③ scheduleSendingRecheck 没在跑还挂着 live → 兜底对账');

ok(html.includes('absorbStaleLiveIntoHistory(turnSession)')
  && html.includes('async function absorbStaleLiveIntoHistory(turnSession)')
  && html.includes("fetch('/api/sessions/select'") && html.includes('window.renderTurns(turns)'),
  '④ 发新消息前 absorbStaleLiveIntoHistory 把上一轮直播快照吸回历史');

/* 语法检查 */
{
  const cp = await import('node:child_process');
  let r = cp.spawnSync('node', ['--check', path.join(ROOT, 'public/ui/chat.js')], { encoding: 'utf8' });
  ok(r.status === 0, 'chat.js 语法通过', String(r.stderr).slice(0, 160));
  const re = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  let m, i = 0, bad = 0;
  while ((m = re.exec(html))) {
    const attr = m[1] || ''; const body = m[2]; i++;
    if (!body.trim() || /type=["']module/.test(attr)) continue;
    const f = path.join(os.tmpdir(), 'xy-settle-' + process.pid + '-' + i + '.js');
    fs.writeFileSync(f, body);
    const rr = cp.spawnSync('node', ['--check', f], { encoding: 'utf8' });
    try { fs.unlinkSync(f); } catch {}
    if (rr.status !== 0) bad++;
  }
  ok(bad === 0, 'index.html 内联脚本语法通过', 'bad=' + bad);
}

console.log('── check-settle-live-retry：' + pass + ' 过 / ' + fail + ' 挂 ──');
process.exit(fail ? 1 : 0);
