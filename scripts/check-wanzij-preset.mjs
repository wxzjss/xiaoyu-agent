#!/usr/bin/env node
/**
 * 守卫：模型页【丸子中转】预设地址不许回退到已死的 napi 子域。
 *
 * 背景（2026-12-30 实测，本机双域名对照，各用各自条目的 key，脱敏）：
 *   · https://napi.wanzij.cn/v1 + 丸子条目 key ：GET /models 404 (286ms，nginx)；
 *     POST /chat/completions(stream) 404 (89ms，整站 404)。
 *   · https://wanzij.cc/v1 + astra 条目 key   ：GET /models 200 (557ms，8 个模型含 gpt-6.3-astra)；
 *     POST chat 200 (4094ms 首 token，data: 流)。
 *   · https://wanzij.cc/v1 + 丸子条目 key（交叉核） ：GET /models 200 (546ms，3 个含 deepseek-v4.1-flash-1017)；
 *     POST chat 200 (1551ms，data: 流)。
 * 预设写错会让每次新建丸子条目都带死址，所以在静态层钉死活地址。
 * 判活代码：只认 PROVIDERS 表里 key='wanzi' 那一行的 base（剥注释后匹配）。
 *
 * 跑法：node scripts/check-wanzij-preset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const DEAD = 'https://napi.wanzij.cn/v1';
const LIVE = 'https://wanzij.cc/v1';

/* 剥掉 PROVIDERS 表内的注释，避免注释里的旧址混淆判据（只判活代码） */
const m = html.match(/const PROVIDERS = \[([\s\S]*?)\n\];/);
if (!m) { console.log('  ❌ 抠不到 PROVIDERS 预设表'); process.exit(1); }
const body = m[1]
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');
const wanzi = body.match(/key:\s*'wanzi',\s*name:\s*'丸子中转',\s*base:\s*'([^']*)'/);

let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) console.log('  ✅ ' + name);
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' —— ' + extra : '')); }
};

ok('抠得到丸子预设条目（key=wanzi 活代码）', Boolean(wanzi));
ok('丸子预设 base = 实测通的域名 ' + LIVE, wanzi && wanzi[1] === LIVE, wanzi && wanzi[1]);
ok('丸子预设不再指向已死 napi 子域', wanzi && wanzi[1] !== DEAD, wanzi && wanzi[1]);
ok('丸子条目仍带 match /wanzij/i（认地址不变）', /key:\s*'wanzi'[\s\S]{0,300}match:\s*\/wanzij\/i/.test(body));

console.log('\n丸子预设地址：' + (fail ? fail + ' 挂' : '全过') + '（期望 ' + LIVE + '）');
process.exit(fail ? 1 : 0);
