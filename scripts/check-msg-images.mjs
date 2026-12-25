#!/usr/bin/env node
/**
 * check-msg-images.mjs — 【一条消息带几张图不设上限（2026-12-25）】
 *
 * 主人原话：
 *   「手机版一次只能发四张图？我要求不限制。」
 *   「电脑版是不是也只能发四张图？如果是，也改」
 *
 * 桌面端过去在 src/attach.mjs 的 inflateImages 里有 MAX_IMGS = 4：
 * 第 5 张起只把路径写在文字里、不进上下文（等于模型只看到前 4 张）。
 * 这条门禁钉两件事：
 *   ① 源码里不再有按张数截断（MAX_IMGS / slice(0, N) / 「没塞进上下文」）；
 *   ② 真跑：7 张图喂给 inflateImages，7 个 image_url 一个不少，文字里没有省略提示。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateImages } from '../src/attach.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
let fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
};

console.log('一、源码：不再按张数截断');
const raw = fs.readFileSync(path.join(ROOT, 'src', 'attach.mjs'), 'utf8');
const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
ok(!/MAX_IMGS/.test(code), 'attach.mjs 里不再有 MAX_IMGS 常量');
ok(!/imgs\s*\.\s*slice\s*\(\s*0\s*,\s*\d+\s*\)/.test(code), '不再对 imgs 做 slice(0, N) 截断');
ok(!/没塞进上下文/.test(code), '不再拼「还有 N 张图没塞进上下文」的省略提示');

console.log('二、真跑：7 张图全进 content');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chk-msg-images-'));
try {
  const imgs = [];
  for (let i = 0; i < 7; i++) {
    const p = path.join(dir, `img-${i}.png`);
    fs.writeFileSync(p, Buffer.from([0x89, 0x50, 0x4e, 0x47, i]));
    imgs.push(p);
  }
  const out = inflateImages({ role: 'user', content: '看这七张图', _images: imgs });
  const parts = Array.isArray(out && out.content) ? out.content : [];
  const imageParts = parts.filter((x) => x && x.type === 'image_url');
  ok(imageParts.length === 7, `7 张图全部变成 image_url（实际 ${imageParts.length}）`);
  ok(imageParts.every((x) => x.image_url && /^data:image\/png;base64,/.test(x.image_url.url)),
    '每个 image_url 都带真实的 data URL');
  const textAll = parts.filter((x) => x && x.type === 'text').map((x) => String(x.text || '')).join('\n');
  ok(!textAll.includes('没塞进上下文'), '文字里不再出现省略提示');
  const many = inflateImages({
    role: 'user', content: '十二张',
    _images: Array.from({ length: 12 }, (_, i) => imgs[i % imgs.length]),
  });
  const mp = Array.isArray(many && many.content) ? many.content : [];
  ok(mp.filter((x) => x && x.type === 'image_url').length === 12, '12 张也一张不少');
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 临时目录，删不掉也不影响结论 */ }
}

console.log(`\n通过 ${pass} / ${pass + fail}`);
process.exit(fail ? 1 : 0);
