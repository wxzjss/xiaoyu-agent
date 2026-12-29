// check-update-speed.mjs — 1.1.111 更新渠道按速度排序哨兵
//
// 主人令：「为什么手机版与电脑版都是检查更新检查很久？不能按速度快慢排序吗？
// 然后速度快的先检查，检查到了就不用速度慢的通道，如果没检查到，后面的通道
// 检查到了，那下次就先用那个通道。」
//
// 本哨兵做两件事（不联网，离机可跑）：
//   1. 行为：真 import updater-channels，断言排序口径（快者先、无记录靠后保持默认序、
//      失败翻倍降级、成功 EMA 贴近最近样本）；桌面 latestRelease 用桩 fetch 断言
//      「首个可用 API 命中即停，不再往后问」。
//   2. 源码契约：双端都接了 orderedChannels/chanOk/chanFail 与落盘记忆，
//      手机 check() 是问到即停（break）而不是问完所有渠道再对账。
//
// 跑法：node scripts/check-update-speed.mjs
import { readFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// 【严检修】必须在 import 产品模块之前把数据目录指到临时目录：config.mjs 按
// MINI_AGENT_DATA 选数据根，本门禁的探针渠道 + latestRelease 桩都会真实落盘
// .state/update-channels.json。不隔离时（仓库根直接跑）会把 __门禁探针渠道…
// 和桩造的耗时写进主人真数据（实锤：AppData 真文件里已有 5 条探针名）。
// ESM 静态 import 会提升到模块顶层先执行，所以改动态 import，先设 env 再加载。
if (!process.env.MINI_AGENT_DATA) {
  process.env.MINI_AGENT_DATA = mkdtempSync(join(tmpdir(), 'xy-check-upd-'));
}
const { orderChannels, noteChannelOk, noteChannelFail, channelScores } = await import('../src/updater-channels.mjs');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
};

console.log('== 行为：渠道速度排序纯函数 ==');
const names = ['直连API', 'gh-proxy API', 'gh-proxy 网页', 'ghproxy.net 网页', 'GitHub 网页'];

ok('无记录 → 保持默认顺序', JSON.stringify(orderChannels(names, {})) === JSON.stringify(names));
ok('有分数 → 按快照升序（最快的排第一）', JSON.stringify(orderChannels(names, { 'gh-proxy API': 300, '直连API': 900 })) === JSON.stringify(['gh-proxy API', '直连API', 'gh-proxy 网页', 'ghproxy.net 网页', 'GitHub 网页']));
ok('分数只影响有记录者，无记录者相对顺序不变', JSON.stringify(orderChannels(names, { 'GitHub 网页': 100 })) === JSON.stringify(['GitHub 网页', '直连API', 'gh-proxy API', 'gh-proxy 网页', 'ghproxy.net 网页']));

const probe = '__门禁探针渠道' + Date.now(); // 每轮新名，免被上轮落盘分数污染
noteChannelOk(probe, 200);
noteChannelFail(probe);
const sc = channelScores();
ok('记成功再记失败 → 分数翻倍降级（200→400）', sc[probe] === 400, String(sc[probe]));
noteChannelOk(probe, 100);
ok('再记成功 100ms → EMA 贴近最近样本（400→250）', channelScores()[probe] === 250, String(channelScores()[probe]));

console.log('== 行为：桌面 latestRelease 命中即停 ==');
const realFetch = globalThis.fetch;
const seen = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  seen.push(u);
  if (u.includes('api.github.com') && !u.includes('gh-proxy')) {
    return {
      ok: true, status: 200, url: u,
      json: async () => ({ tag_name: 'v9.9.9', assets: [{ name: 'XiaoyuAgent-9.9.9-Setup-x64.exe', size: 10, digest: 'sha256:' + 'a'.repeat(64) }] }),
      text: async () => '', arrayBuffer: async () => new ArrayBuffer(0),
      headers: { get: () => null },
    };
  }
  throw new TypeError('fetch failed');
};
let out = null;
try {
  const mod = await import(new URL(`../src/updater-installer.mjs?speed=${Math.random()}`, import.meta.url).href);
  out = await mod.latestRelease();
} finally {
  globalThis.fetch = realFetch;
}
ok('直连命中 → ok 且版本对', out && out.ok && out.version === '9.9.9', JSON.stringify(out).slice(0, 200));
ok('命中即停：只问了排第一的渠道，没再往后问', seen.length === 1, seen.join(' | '));

console.log('== 源码契约：双端接线 ==');
const deskCh = readFileSync(join(ROOT, 'src', 'updater-channels.mjs'), 'utf8');
const deskIn = readFileSync(join(ROOT, 'src', 'updater-installer.mjs'), 'utf8');
const mob = readFileSync(join(ROOT, 'mobile', 'app', 'src', 'main', 'java', 'com', 'xiaoyu', 'agent', 'mobile', 'net', 'Updater.java'), 'utf8');

ok('桌面记忆模块在（落盘 update-channels.json）', deskCh.includes('update-channels.json'));
ok('桌面 latestRelease 按速度排序', deskIn.includes('orderChannels'));
ok('桌面命中记速度 noteChannelOk', deskIn.includes('noteChannelOk'));
ok('桌面失败记降级 noteChannelFail', deskIn.includes('noteChannelFail'));
ok('桌面下载镜像按速度探测 orderedMirrorIdxs', deskIn.includes('orderedMirrorIdxs'));

ok('手机有 chanOk/chanFail 速度记忆', mob.includes('chanOk(') && mob.includes('chanFail('));
ok('手机有 orderedChannels 排序', mob.includes('orderedChannels()'));
ok('手机 check 遍历排序后渠道', mob.includes('orderedChannels()') && mob.includes('chanKey(ch)'));
ok('手机命中即停（break 在 chanOk 之后）', (() => { const i = mob.indexOf('chanOk(chanKey(ch)'); const j = mob.indexOf('break;', i); return i >= 0 && j > i && j - i < 200; })());
ok('手机下载镜像按速度 orderedMirrors', mob.includes('orderedMirrors()'));
ok('手机记忆落 SharedPreferences PREF_CHAN', mob.includes('PREF_CHAN') && mob.includes('getSharedPreferences'));

console.log('== 源码契约：电脑版右下角新版提醒 ==');
const page = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
ok('右下角角标接了已下好新版（ready.to）', page.includes('s.ready.to'));
ok('角标文案写明已下好并可点', page.includes('已下好，点我去装'));
ok('角标定时复核（60 秒）', page.includes('setInterval(checkReady, 60000)'));
ok('启动自动查仍在（main.cjs quickVersionCheck）', readFileSync(join(ROOT, 'electron', 'main.cjs'), 'utf8').includes('quickVersionCheck'));

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
