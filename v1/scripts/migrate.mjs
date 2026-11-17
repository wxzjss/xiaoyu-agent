/**
 * 迁移脚本：把 v0 的数据搬到 v1。
 *
 *   node scripts/migrate.mjs --dry     只看会迁多少
 *   node scripts/migrate.mjs           真迁
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateFromV0, previewV0 } from '../src/store/migrate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const v0Root = resolve(here, '..', '..'); // v1/scripts → v1 → 小鱼Agent
const dry = process.argv.includes('--dry');

const pre = await previewV0(v0Root);
console.log('待迁移：', pre);

if (dry) {
  console.log('（dry 模式，什么都没写）');
  process.exit(0);
}

const r = await migrateFromV0(v0Root, { dryRun: false });
console.log('结果：', r);
