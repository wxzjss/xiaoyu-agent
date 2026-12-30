#!/usr/bin/env node
/**
 * check-battery-live —— #802「电脑/手机电量像时间一样实时同步给 AI」门禁。
 *
 * 钉死的口径：
 *   · 桌面三处注入点都带电量段（同一行内追加，不新加消息）：
 *       ① 主路工具后尾巴 agent.mjs「〔程序实况·工具后〕…」+ batterySeg(readBatteryNow())
 *       ② 子路轮首 subagent.mjs → ctxLiveLine（ctx-live.mjs 内拼电量段）
 *       ③ 子路工具尾巴 subagent.mjs → ctxLiveLine（同上）
 *   · 现算不缓存：ctx-live.mjs 里 readBatteryNow 每次同步起 powershell 查 WMI
 *     容量法（Remaining/Full），timeout≤500ms；超时/失败/无电池 → batterySeg(null)
 *     标「电量未知」，绝不编 0 或假数字；约剩分钟只在 EstimatedRunTime 正常
 *     区间（1..1440）且放电时写，插电哨兵值不写。
 *   · 低电量阈值 ≤20% 且放电 → 追加「低电量，长任务先跟主人说一声」
 *     （判据写死在 ctx-live.mjs #802 注释与 LOW_BATTERY_PCT 常量）。
 *   · 手机端：ContextMeter.readBatteryNow(ACTION_BATTERY_CHANGED 粘性广播现算)
 *     + batterySeg 纯函数同口径文案；liveBlock / SubAgentTool.ctxLiveLineForJob /
 *     ToolLoop 工具尾巴三处注入点在；组装点 LocalChatActivity 填 ThreadLocal/链入。
 *   · 数值口径直测 _batteryParse / batterySeg（喂合成 CAP/W32 输出，不只 grep）。
 *
 * 注入红→绿自证：XY_BAT_INJECT_BREAK=1 时把桌面轮首电量段（ctxLiveLine 里
 *   `' ' + batterySeg(...)` 那段）从断言文本里抹掉 → 断言①变红（退出码非 0）；
 *   不设 env 时恢复绿。留痕见回执。
 *
 * 隔离：直测走子进程 + MINI_AGENT_DATA 临时目录，自证 config.dataDir == 临时目录。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BREAK = process.env.XY_BAT_INJECT_BREAK === '1';
let fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { console.log('  ✓ ' + name); return true; }
  fail += 1;
  console.log('  ✗ ' + name + (extra ? '   ' + extra : ''));
  return false;
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const ctxlive = read('src/ctx-live.mjs');
const agent = read('src/agent.mjs');
const sub = read('src/subagent.mjs');
const mobileCtx = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/ContextMeter.java');
const mobileSub = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/SubAgentTool.java');
const mobileLoop = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java');
const mobileMain = read('mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java');

/* 断言用文本：BREAK 时把桌面轮首电量段摘掉（模拟摘注入），断言①必须因此红 */
const ctxForAssert = BREAK ? ctxlive.replace(/' ' \+ batterySeg\(opts[^;]*;/, '') : ctxlive;
ok('注入验证钩子自证（摘掉轮首电量段后字符串确实不在）',
  BREAK ? !/' ' \+ batterySeg\(opts/.test(ctxForAssert) : /' ' \+ batterySeg\(opts/.test(ctxForAssert));

console.log('[1] 桌面三处注入点带电量段');
ok('① ctxLiveLine 轮首拼电量段（batterySeg(readBatteryNow()) 现算）',
  /' ' \+ batterySeg\(opts && opts\.battery !== undefined \? opts\.battery : readBatteryNow\(\)\)/.test(ctxForAssert));
/* 【#813 C6/C7】子路轮首升级整段 ctxLiveText 后不走 ctxLiveLine 自带电量，
 * 改为整段末尾现算 batterySeg(readBatteryNow()) 拼入（同主路口径现算不缓存）；
 * 工具尾巴仍走 ctxLiveLine 一行版（自带电量段）。两条都钉，缺一条即红。 */
ok('②③ 子路轮首整段现算拼电量段 + 工具尾巴走 ctxLiveLine（电量自动带上）',
  /batterySeg\(\s*readBatteryNow\(\)\s*\)/.test(sub)
  && /_subCtxText = ctxLiveText\(subSessionId/.test(sub)
  && /const _line2 = ctxLiveLine\(subSessionId/.test(sub));
ok('主路工具后尾巴拼 batterySeg(readBatteryNow())（agent.mjs）',
  /batterySeg\(readBatteryNow\(\)\)/.test(agent)
  && /〔程序实况·工具后〕/.test(agent)
  && /import \{[^}]*batterySeg[^}]*readBatteryNow[^}]*\} from '\.\/ctx-live\.mjs'/.test(agent));

console.log('[2] 取电量：现算不缓存 + 短超时 + 失败标未知不编数');
ok('readBatteryNow 同步现查 WMI 容量法（RemainingCapacity/FullChargedCapacity）',
  /BatteryStatus/.test(ctxlive) && /BatteryFullChargedCapacity/.test(ctxlive)
  && /execFileSync\('powershell'/.test(ctxlive));
ok('超时 ≤500ms（timeoutMs=500 缺省）',
  /export function readBatteryNow\(timeoutMs = 500\)/.test(ctxlive));
ok('取不到返回 null → batterySeg 标电量未知（绝不编 0）',
  /return null;/.test(ctxlive) && /if \(!b \|\| !Number\.isFinite\(Number\(b\.pct\)\)\) return '电量未知';/.test(ctxlive));
ok('低电量阈值常量 + 判据注释在（≤20% 且放电）',
  /const LOW_BATTERY_PCT = 20;/.test(ctxlive)
  && /pct <= LOW_BATTERY_PCT && kind === 'discharging'/.test(ctxlive)
  && /低电量，长任务先跟主人说一声/.test(ctxlive));

console.log('[3] 手机端注入点在 + 现算粘性广播');
ok('ContextMeter.readBatteryNow 用 ACTION_BATTERY_CHANGED 粘性广播现读 level/scale/plugged',
  /ACTION_BATTERY_CHANGED/.test(mobileCtx) && /EXTRA_LEVEL/.test(mobileCtx)
  && /EXTRA_SCALE/.test(mobileCtx) && /EXTRA_PLUGGED/.test(mobileCtx)
  && /registerReceiver\(null/.test(mobileCtx));
ok('ContextMeter.liveBlock 拼电量段（batterySeg(liveBlockBatteryPct()…）',
  /已用占窗口[\s\S]{0,200}batterySeg\(liveBlockBatteryPct\(\), liveBlockBatteryKind\(\)\)/.test(mobileCtx));
ok('组装点 LocalChatActivity 填电量（liveBlock 前 setLiveBattery + 子路链 batteryNow + ToolLoop 前再填）',
  (mobileMain.match(/setLiveBattery\(ContextMeter\.readBatteryNow\(this\)\)/g) || []).length >= 2
  && /\.batteryNow\(ContextMeter\.readBatteryNow\(this\)\)/.test(mobileMain));
ok('手机子路轮首 ctxLiveLineForJob 拼电量段（SubAgentTool.batterySeg）',
  /batterySeg\(b\[0\], b\[1\]\)/.test(mobileSub) && /电量未知/.test(mobileSub));
ok('手机 ToolLoop 工具尾巴拼电量段（liveBatteryPctForTail）',
  /liveBatteryPctForTail\(\)/.test(mobileLoop) && /batterySeg\(/.test(mobileLoop));

console.log('[4] 数值口径直测（子进程隔离）');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xy-bat-live-'));
const probe = `
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const root = ${JSON.stringify(ROOT)};
const asUrl = (p) => pathToFileURL(p).href;
const { config } = await import(asUrl(path.join(root, 'src/config.mjs')));
const M = await import(asUrl(path.join(root, 'src/ctx-live.mjs')));
const out = { dataDir: config.dataDir, cases: {} };
// 容量法：剩 50693/满电 51112 = 99%，接着电
out.cases.p1 = M._batteryParse('CAP=50693|51112|0|0|1\\nW32=99|2|71582788');
// 放电 18% + Win32 给预计剩余 47 分钟 → 低电量警告句
out.cases.p2 = M._batteryParse('CAP=9000|50000|0|1|0\\nW32=18|1|47');
// 充电中 62%
out.cases.p3 = M._batteryParse('CAP=31000|50000|1|0|1\\nW32=60|6|71582788');
// 无电池/查不到 → null → 未知，绝不编
out.cases.p4 = M._batteryParse('');
out.cases.seg1 = M.batterySeg(out.cases.p1);
out.cases.seg2 = M.batterySeg(out.cases.p2);
out.cases.seg3 = M.batterySeg(out.cases.p3);
out.cases.segLowCharge = M.batterySeg({ pct: 18, kind: 'charging', remainMin: 0 });
out.cases.segNull = M.batterySeg(null);
out.cases.segSentinel = M.batterySeg({ pct: 50, kind: 'discharging', remainMin: 71582788 });
// ctxLiveLine 拼电量段（显式 battery，不起 powershell）
out.cases.line = M.ctxLiveLine('bat-line', { model: 'deepseek-v4.1-flash', estimate: 120000, battery: { pct: 62, kind: 'charging', remainMin: 0 } });
out.cases.lineUnknown = M.ctxLiveLine('bat-line-2', { model: 'deepseek-v4.1-flash', estimate: 120000, battery: null });
console.log(JSON.stringify(out));
`;
const run = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
  cwd: ROOT,
  env: { ...process.env, MINI_AGENT_DATA: tmp },
  encoding: 'utf8',
});
let R = null;
try { R = JSON.parse(String(run.stdout || '').trim().split('\n').pop()); } catch {}
if (!R || run.status !== 0) {
  console.log('  ✗ 子进程没跑通：' + String(run.stderr || '').slice(0, 800));
  fail += 1;
} else {
  ok('子进程 config.dataDir == 临时目录（隔离成立）', path.resolve(R.dataDir) === path.resolve(tmp), '实际 ' + R.dataDir);
  const C = R.cases || {};
  ok('容量法：99% 接着电（插电哨兵预计剩余不乱写）',
    C.p1 && C.p1.pct === 99 && C.p1.kind === 'online' && C.p1.remainMin === 0, JSON.stringify(C.p1));
  ok('放电 18%：kind=discharging + 约剩 47 分钟',
    C.p2 && C.p2.pct === 18 && C.p2.kind === 'discharging' && C.p2.remainMin === 47, JSON.stringify(C.p2));
  ok('充电 62%：kind=charging',
    C.p3 && C.p3.pct === 62 && C.p3.kind === 'charging', JSON.stringify(C.p3));
  ok('查不到 → null（不编数）', C.p4 === null, JSON.stringify(C.p4));
  ok('文案：电量99%（接着电）', C.seg1 === '电量99%（接着电）', String(C.seg1));
  ok('文案：放电含约剩分钟 + 低电量警告句（≤20%且放电）',
    /电量18%（放电中，约剩47分钟）/.test(String(C.seg2 || '')) && /低电量，长任务先跟主人说一声/.test(String(C.seg2 || '')), String(C.seg2));
  ok('文案：充电中', C.seg3 === '电量62%（充电中）', String(C.seg3));
  ok('低电量但充电中 → 不加警告句', !/低电量/.test(String(C.segLowCharge || '')), String(C.segLowCharge));
  ok('取不到标电量未知（null→未知，绝不编 0）', C.segNull === '电量未知', String(C.segNull));
  ok('哨兵预计剩余（71582788）不写约剩分钟', !/约剩/.test(String(C.segSentinel || '')), String(C.segSentinel));
  ok('ctxLiveLine 拼电量段：含电量62%（充电中）同一行',
    /电量62%（充电中）/.test(String(C.line || '')) && /程序实况/.test(String(C.line || '')), String(C.line));
  ok('ctxLiveLine 取不到电池 → 电量未知',
    /电量未知/.test(String(C.lineUnknown || '')), String(C.lineUnknown));
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

console.log('[5] 注入验证态自证（是否处于故意摘注入的红态）');
console.log(BREAK ? '  [BREAK] XY_BAT_INJECT_BREAK=1 已摘桌面轮首电量段（应见上方①红）' : '  [正常] 未设 XY_BAT_INJECT_BREAK');

console.log('');
if (fail > 0) {
  console.log('[check-battery-live] FAIL ×' + fail);
  process.exit(1);
}
console.log('[check-battery-live] PASS');
process.exit(0);
