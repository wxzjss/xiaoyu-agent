/**
 * 发版前敏感信息扫描 —— 命中就中止，不是提醒。
 *
 * 用法：node scripts/scan-secrets.mjs
 * 退出码：0 = 干净，1 = 有问题
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 跳过的目录 */
const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'data', 'ui/dist', '.cache']);

/** 只扫这些后缀 */
const TEXT_EXT = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json', '.md', '.txt', '.css', '.html',
  '.yml', '.yaml', '.bat', '.sh', '.ps1', '.toml', '.ini', '.env',
]);

/** 规则：名称 + 正则 + 说明 */
const RULES = [
  { name: 'OpenAI/通用 sk- key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/, why: 'API Key 泄露' },
  { name: 'Anthropic key', re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/, why: 'API Key 泄露' },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, why: 'GitHub Token 泄露' },
  { name: 'AWS AK', re: /\bAKIA[0-9A-Z]{16}\b/, why: 'AWS 密钥' },
  { name: '私钥块', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, why: '私钥泄露' },
  { name: 'Windows 用户路径', re: /C:\\\\Users\\\\[A-Za-z0-9._-]+\\\\/, why: '暴露本机用户名' },
  { name: '内网地址', re: /\b(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/, why: '暴露内网结构' },
];

const hits = [];
let scanned = 0;

async function walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIR.has(e.name)) continue;
      await walk(p);
      continue;
    }
    if (!TEXT_EXT.has(extname(e.name).toLowerCase())) continue;

    let text = '';
    try {
      const buf = await readFile(p);
      if (buf.length > 2 * 1024 * 1024) continue; // 超过 2MB 不扫
      text = buf.toString('utf8');
    } catch {
      continue;
    }
    scanned++;

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const r of RULES) {
        if (r.re.test(lines[i])) {
          hits.push({ file: p.replace(ROOT, '.'), line: i + 1, rule: r.name, why: r.why, sample: lines[i].trim().slice(0, 100) });
        }
      }
    }
  }
}

await walk(ROOT);

console.log(`扫描 ${scanned} 个文本文件，规则 ${RULES.length} 条\n`);

if (!hits.length) {
  console.log('✅ 没发现敏感信息，可以发版。');
  process.exit(0);
}

console.log(`❌ 发现 ${hits.length} 处问题：\n`);
for (const h of hits.slice(0, 50)) {
  console.log(`  ${h.file}:${h.line}  [${h.rule}]  ${h.why}`);
  console.log(`    ${h.sample}\n`);
}
if (hits.length > 50) console.log(`  …还有 ${hits.length - 50} 处\n`);
console.log('发版中止。先清理这些再跑一次。');
process.exit(1);
