#!/usr/bin/env node
/**
 * 守卫：模型页【常用厂商预设】(public/index.html 的 PROVIDERS 表) 不许悄悄丢项。
 *
 * 2026-12-27 主人要求新增【Niko中转】(https://us-1.nikoapi.xyz/v1，模型 muse-ember-1.1)。
 * 预设表是纯前端写死的，放错地址/删掉一条不会报错，只会让下拉里少一项、地址认不出来。
 * 这里静态校验：Niko 一条在场、地址/模型名对得上、没有重复 key/base。
 *
 * 跑法：node scripts/check-model-providers.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

let pass = 0; let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' —— ' + extra : '')); }
};

/* 抠 PROVIDERS 数组本体（key/name/base 三个字段足够认条目） */
const m = html.match(/const PROVIDERS = \[([\s\S]*?)\n\];/);
ok('抠得到 PROVIDERS 预设表', Boolean(m));
const body = m ? m[1] : '';
const entries = [];
for (const mm of body.matchAll(/key:\s*'([^']+)',\s*name:\s*'([^']*)',\s*base:\s*'([^']*)'/g)) {
  entries.push({ key: mm[1], name: mm[2], base: mm[3] });
}
ok('预设表条目数像样（>10）', entries.length > 10, entries.length + ' 条');

const niko = entries.find((e) => e.key === 'niko');
ok('有 Niko中转 预设（key=niko）', Boolean(niko));
ok('Niko中转 名字正确', niko && niko.name === 'Niko中转', niko && niko.name);
ok('Niko中转 地址正确', niko && niko.base === 'https://us-1.nikoapi.xyz/v1', niko && niko.base);
ok('Niko中转 条目里带 muse-ember-1.1', /key:\s*'niko'[\s\S]{0,400}muse-ember-1\.1/.test(body));
ok('Niko中转 条目带 match（nikoapi 认地址）', /key:\s*'niko'[\s\S]{0,300}match:\s*\/nikoapi\/i/.test(body));

const keys = entries.map((e) => e.key);
const bases = entries.map((e) => e.base).filter(Boolean);
ok('预设 key 不重复', new Set(keys).size === keys.length);
ok('预设 base 不重复', new Set(bases).size === bases.length, bases.length + ' 个地址');

/* 丸子那条不能被挤掉（相邻、同类中转预设） */
const wanzi = entries.find((e) => e.key === 'wanzi');
ok('丸子中转 还在（没被误伤）', Boolean(wanzi) && wanzi.base === 'https://napi.wanzij.cn/v1');

console.log(`\n模型页预设表：${pass} 过 / ${fail} 挂`);
process.exit(fail ? 1 : 0);
