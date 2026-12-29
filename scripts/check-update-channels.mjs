// check-update-channels.mjs — 1.1.95 双端检查更新多渠道兜底哨兵
//
// 主人令：「让检查更新和下载一样有各种渠道兜底，检查更新最好是每个渠道都查一遍」
// 「手机版和电脑版这方面都要更新」。
//
// 本哨兵做两件事（不联网，离机可跑）：
//   1. 行为：真 import 桌面 updater-installer.latestRelease()，
//      把 global fetch 换成桩，按渠道顺序喂结果，断言：
//      ① 直连 API 通 → 直接用它，via=直连API；
//      ② 直连挂、gh-proxy API 通 → 用 gh-proxy，via=gh-proxy API；
//      ③ API 两条都挂、网页通 → webOnly=true、只给版本没附件（不冒充下好了）；
//      ④ 全挂 → ok=false 且 reason 拼上每个渠道名；
//      ⑤ API 与网页 tag 不一致 → 认 API 的（对账不被网页带偏）。
//   2. 源码契约：双端渠道表同构（桌面 CHECK_CHANNELS 五条、手机 Updater.CHECK_CHANNELS 五条），
//      且不含实测 DNS 死掉的 ghfast.top 检查口（它在下载表原位不动）。
//
// 跑法：node scripts/check-update-channels.mjs
import { readFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// 【严检修】latestRelease 会按渠道速度记忆落盘 .state/update-channels.json；本门禁
// 的桩 fetch 会给真渠道名记下假耗时（实测 120000 超时分、失败计数）。必须在任何
// 产品模块加载前把 MINI_AGENT_DATA 指到临时目录隔离（产品 import 在下方动态 import）。
if (!process.env.MINI_AGENT_DATA) {
  process.env.MINI_AGENT_DATA = mkdtempSync(join(tmpdir(), 'xy-check-chan-'));
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
const ok = (label, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
};

const realFetch = globalThis.fetch;
const API_BODY = JSON.stringify({ tag_name: 'v9.9.9', assets: [{ name: 'XiaoyuAgent-9.9.9-Setup-x64.exe', size: 10, digest: 'sha256:' + 'a'.repeat(64) }] });
const API_BODY2 = JSON.stringify({ tag_name: 'v8.8.8', assets: [] });

function fakeRes({ status = 200, url = '', json = null, text = '' }) {
  return {
    ok: status >= 200 && status < 300,
    status,
    url,
    json: async () => (typeof json === 'string' ? JSON.parse(json) : json),
    text: async () => text,
    arrayBuffer: async () => new ArrayBuffer(0),
    headers: { get: () => null },
  };
}

async function runCase(label, router, expect) {
  const seen = [];
  globalThis.fetch = async (url, opts) => {
    const u = String(url);
    seen.push(u);
    const r = router(u);
    if (r === 'throw') throw new TypeError('fetch failed');
    return r;
  };
  let out = null;
  try {
    const mod = await import(new URL(`../src/updater-installer.mjs?case=${label}-${Math.random()}`, import.meta.url).href);
    out = await mod.latestRelease();
  } finally {
    globalThis.fetch = realFetch;
  }
  expect(out, seen);
}

console.log('== 行为：五种网络局面 ==');

await runCase('direct-ok', (u) => {
  if (u.includes('api.github.com') && !u.includes('gh-proxy')) return fakeRes({ url: u, json: API_BODY });
  return 'throw';
}, (out) => {
  ok('① 直连通 → ok 且版本对', out.ok && out.version === '9.9.9', JSON.stringify(out).slice(0, 200));
  ok('① via 记直连API', out.via === '直连API', out.via || '');
  ok('① 附件带得出来', Array.isArray(out.assets) && out.assets[0]?.name === 'XiaoyuAgent-9.9.9-Setup-x64.exe');
});

await runCase('proxy-api-ok', (u) => {
  if (u.includes('gh-proxy.com') && u.includes('api.github.com')) return fakeRes({ url: u, json: API_BODY });
  return 'throw';
}, (out) => {
  ok('② 直连挂/gh-proxy API 通 → ok', out.ok && out.version === '9.9.9', JSON.stringify(out).slice(0, 200));
  ok('② via=gh-proxy API', out.via === 'gh-proxy API', out.via || '');
});

await runCase('web-only', (u) => {
  if (u.includes('gh-proxy.com') && u.includes('/releases/latest')) return fakeRes({ url: 'https://github.com/wxzjss/xiaoyu-agent/releases/tag/v7.7.7' });
  return 'throw';
}, (out) => {
  ok('③ API 全挂/网页通 → ok 但 webOnly', out.ok === true && out.webOnly === true, JSON.stringify(out).slice(0, 300));
  ok('③ 版本从网页抠出来', out.version === '7.7.7', out.version || '');
  ok('③ 没附件不冒充', Array.isArray(out.assets) && out.assets.length === 0);
});

await runCase('all-down', () => 'throw', (out) => {
  ok('④ 全挂 → ok=false', out.ok === false, JSON.stringify(out).slice(0, 200));
  ok('④ reason 拼上各渠道名', /直连API/.test(out.reason || '') && /gh-proxy/.test(out.reason || '') && /ghproxy\.net/.test(out.reason || '') && /GitHub 网页/.test(out.reason || ''), (out.reason || '').slice(0, 300));
});

await runCase('tag-mismatch', (u) => {
  if (u.includes('gh-proxy.com') && u.includes('/releases/latest')) return fakeRes({ url: 'https://github.com/wxzjss/xiaoyu-agent/releases/tag/v6.6.6' });
  if (u.includes('api.github.com')) return fakeRes({ url: u, json: API_BODY2 });
  return 'throw';
}, (out) => {
  ok('⑤ tag 不一致认 API', out.ok && out.version === '8.8.8', JSON.stringify(out).slice(0, 200));
});

console.log('== 源码契约：双端渠道表同构 ==');
const desk = readFileSync(join(ROOT, 'src', 'updater-installer.mjs'), 'utf8');
const deskUp = readFileSync(join(ROOT, 'src', 'updater.mjs'), 'utf8');
const mob = readFileSync(join(ROOT, 'mobile', 'app', 'src', 'main', 'java', 'com', 'xiaoyu', 'agent', 'mobile', 'net', 'Updater.java'), 'utf8');

ok('桌面 CHECK_CHANNELS 在', /const CHECK_CHANNELS/.test(desk));
ok('桌面含直连API', desk.includes("name: '直连API'"));
ok('桌面含 gh-proxy API', desk.includes('gh-proxy.com') && desk.includes('api.github.com'));
ok('桌面含 gh-proxy 网页', /gh-proxy\.com.*releases\/latest/.test(desk));
ok('桌面含 ghproxy.net 网页', /ghproxy\.net.*releases\/latest/.test(desk));
ok('桌面含 GitHub 网页兜底', /github\.com.*releases\/latest/.test(desk));
ok('桌面检查表不含 ghfast 检查口', !/ghfast\.top\/`?\$\{API_LATEST\}/.test(desk) && !desk.includes('ghfast.top/' + '${API_LATEST}'));
ok('桌面下载镜像默认序仍 ghfast 第一（1.1.111 起按速度排序、无记录保默认序）', desk.includes("name: '镜像ghfast'") && desk.indexOf("name: '镜像ghfast'") < desk.indexOf("name: '镜像gh-proxy'"));
ok('桌面 latestRelease 遍历渠道（1.1.111：按速度排序后遍历）', /for \(const ch of ordered\)/.test(desk) && desk.includes('orderChannels'));
ok('桌面网页渠道抠 /tag/', desk.includes('/tag/'));
ok('桌面 webOnly 如实报拿不到附件', desk.includes('拿不到附件清单'));
ok('updater.mjs 下载前拦 webOnly', deskUp.includes('rel.webOnly') && deskUp.includes('拿不到附件'));

ok('手机 CHECK_CHANNELS 在', mob.includes('CHECK_CHANNELS'));
ok('手机含直连API(api)', mob.includes('"api"'));
ok('手机含 gh-proxy API', mob.includes('gh-proxy.com/https://api.github.com'));
ok('手机含 gh-proxy 网页', mob.includes('gh-proxy.com/https://github.com'));
ok('手机含 ghproxy.net 网页', mob.includes('ghproxy.net/https://github.com'));
ok('手机下载表仍 ghfast 第一', mob.includes('"https://ghfast.top/"'));
ok('手机 check 遍历每渠道', mob.includes('for (String ch : CHECK_CHANNELS)'));
ok('手机 fetchVersionTag 抠 /tag/', mob.includes('fetchVersionTag') && mob.includes('/tag/'));

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
